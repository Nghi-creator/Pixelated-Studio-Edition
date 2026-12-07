"""Standalone state-machine experiment. No imports from the runtime or launcher."""

import multiprocessing
import os
import sqlite3
import tempfile
import unittest
from contextlib import closing
from pathlib import Path

# Deliberately incompatible with the operator's scope and grant-consumer interface.
SCOPE = b'{"purpose":"fixture-only","trial":"dummy-1"}'


class FixtureAuthority:
    def __init__(self, database, epoch):
        self.database = database
        self.epoch = epoch

    @classmethod
    def restart(cls, database):
        with closing(sqlite3.connect(database)) as db, db:
            db.execute("BEGIN IMMEDIATE")
            db.execute("CREATE TABLE IF NOT EXISTS authority (epoch INTEGER NOT NULL)")
            db.execute("""CREATE TABLE IF NOT EXISTS fixture (
                id INTEGER PRIMARY KEY, epoch INTEGER NOT NULL, scope BLOB NOT NULL,
                deadline INTEGER NOT NULL, state TEXT NOT NULL)""")
            if not db.execute("SELECT 1 FROM authority").fetchone():
                db.execute("INSERT INTO authority VALUES (0)")
            db.execute("UPDATE authority SET epoch = epoch + 1")
            db.execute("UPDATE fixture SET state = 'expired' WHERE state = 'pending'")
            epoch, = db.execute("SELECT epoch FROM authority").fetchone()
        return cls(database, epoch)

    def issue_dummy(self, deadline):
        with closing(sqlite3.connect(self.database)) as db, db:
            db.execute("BEGIN IMMEDIATE")
            if db.execute("SELECT epoch FROM authority").fetchone() != (self.epoch,):
                raise ValueError("retired fixture authority")
            return db.execute("INSERT INTO fixture(epoch, scope, deadline, state) VALUES (?, ?, ?, 'pending')",
                              (self.epoch, SCOPE, deadline)).lastrowid

    def decide(self, ticket, scope, clock, action):
        if action not in ("spent", "revoked"):
            raise ValueError("invalid terminal state")
        with closing(sqlite3.connect(self.database)) as db, db:
            db.execute("BEGIN IMMEDIATE")
            # Sample after taking the writer lock. Returning leaves the
            # transaction context and commits before the worker can reply.
            now = clock()
            db.execute("""UPDATE fixture SET state = 'expired'
                WHERE id = ? AND epoch = ? AND state = 'pending' AND deadline <= ?""",
                       (ticket, self.epoch, now))
            updated = db.execute("""UPDATE fixture SET state = ?
                WHERE id = ? AND epoch = (SELECT epoch FROM authority) AND epoch = ?
                AND scope = ? AND state = 'pending' AND deadline > ?""",
                                 (action, ticket, self.epoch, scope, now))
            return updated.rowcount == 1


def worker(database, epoch, ticket, action, pipe, lose_reply):
    with pipe:
        authority = FixtureAuthority(database, epoch)
        pipe.send("ready")
        pipe.recv()
        won = authority.decide(ticket, SCOPE, lambda: 9, action)
        if lose_reply and won:
            os._exit(47)
        pipe.send(won)


class SyntheticApprovalTests(unittest.TestCase):
    def setUp(self):
        directory = self.enterContext(tempfile.TemporaryDirectory())
        self.database = Path(directory) / "fixture.sqlite"
        self.database.touch(mode=0o600)
        self.authority = FixtureAuthority.restart(self.database)
        self.ticket = self.authority.issue_dummy(10)

    def decide(self, action="spent", scope=SCOPE, now=9):
        return self.authority.decide(self.ticket, scope, lambda: now, action)

    def test_scope_and_single_use(self):
        for mismatch in (SCOPE + b" ", SCOPE.replace(b"dummy-1", b"dummy-2"), b"private_pending_review"):
            self.assertFalse(self.decide(scope=mismatch))
        self.assertTrue(self.decide())
        self.assertFalse(self.decide())
        self.assertFalse(self.decide("revoked"))

    def test_expiry_boundary_is_terminal(self):
        self.assertFalse(self.decide(now=10))
        self.assertFalse(self.decide(now=9))

    def test_revocation_is_terminal(self):
        self.assertTrue(self.decide("revoked"))
        self.assertFalse(self.decide())

    def workers(self, actions, lose_reply=False):
        ctx = multiprocessing.get_context("spawn")
        processes, pipes = [], []
        try:
            for action in actions:
                parent, child = ctx.Pipe()
                process = ctx.Process(target=worker, args=(self.database, self.authority.epoch,
                                      self.ticket, action, child, lose_reply))
                process.start()
                child.close()
                processes.append(process)
                pipes.append(parent)
            for pipe in pipes:
                self.assertTrue(pipe.poll(10))
                self.assertEqual(pipe.recv(), "ready")
            for pipe in pipes:
                pipe.send("go")
            for process in processes:
                process.join(10)
                self.assertEqual(process.exitcode, 47 if lose_reply else 0)
            if lose_reply:
                with self.assertRaises(EOFError):
                    pipes[0].recv()
                return []
            return [pipe.recv() for pipe in pipes]
        finally:
            for process in processes:
                if process.is_alive():
                    process.kill()
                    process.join()
                process.close()
            for pipe in pipes:
                pipe.close()

    def test_competing_spends(self):
        self.assertCountEqual(self.workers(["spent", "spent"]), [True, False])
        self.assertFalse(self.decide())

    def test_spend_races_revocation(self):
        self.assertCountEqual(self.workers(["spent", "revoked"]), [True, False])
        self.assertFalse(self.decide())

    def test_committed_spend_survives_lost_reply_and_restart(self):
        self.workers(["spent"], lose_reply=True)
        self.assertEqual(self.workers(["spent"]), [False])
        self.authority = FixtureAuthority.restart(self.database)
        self.assertFalse(self.decide())
        with closing(sqlite3.connect(self.database)) as db:
            self.assertEqual(db.execute("SELECT state FROM fixture").fetchone(), ("spent",))

    def test_authority_restart_expires_pending_and_fences_old_workers(self):
        old = self.authority
        self.authority = FixtureAuthority.restart(self.database)
        self.assertEqual(self.workers(["spent"]), [False])
        with self.assertRaises(ValueError):
            old.issue_dummy(10)
        self.ticket = self.authority.issue_dummy(10)
        self.assertFalse(old.decide(self.ticket, SCOPE, lambda: 9, "spent"))
        self.assertTrue(self.decide())
