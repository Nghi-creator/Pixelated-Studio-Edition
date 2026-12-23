"""Pressure ownership/cleanup tests use fake processes and never load the host."""
import json
import sys
import unittest
from pathlib import Path
from unittest.mock import Mock, patch

from scripts.research.observations.native.contained_pressure import ContainedPressure


class Processes:
    def __init__(self):
        self.children, self.cpu, self.stopped = {}, {}, set()
        self.activations, self.fail_pin = [], False
        self.owner = None

    def spawn(self, duration):
        assert duration == 40000000000
        pid = 100+len(self.children)
        child = Mock(pid=pid)
        child.stdin.closed = False
        def close():
            child.stdin.closed = True; self.stopped.add(pid)
        child.stdin.close.side_effect = close
        child.wait.side_effect = lambda timeout: 0 if pid in self.stopped else None
        child.poll.side_effect = lambda: 0 if pid in self.stopped else None
        child.kill.side_effect = lambda: self.stopped.add(pid)
        self.children[pid], self.cpu[pid] = child, 1000000
        return child

    def pin(self, pid):
        if self.fail_pin and pid == 101: raise OSError("pin failed")
        return pid

    def handshake(self, child, message, budget): budget.check()
    def identity(self, pid): return "boot", pid*10, self.cpu[pid]
    def exited(self, fd): return fd in self.stopped
    def send(self, fd, sig): self.stopped.add(fd)
    def close(self, fd): pass

    def activate(self, child):
        # Activation must follow durable ownership of BOTH children.
        data = json.loads((Path(self.owner.directory.name) / "intent.json").read_text())
        assert data["state"] == "parked" and len(data["workers"]) == 2
        self.activations.append(child.pid)


class PressureTests(unittest.TestCase):
    def make(self):
        processes = Processes()
        with patch("scripts.research.observations.native.contained_pressure.LinuxProcesses", return_value=processes):
            owner = ContainedPressure()
        processes.owner = owner
        self.addCleanup(owner.close)
        return owner, processes

    @patch("scripts.research.observations.native.contained_pressure.cgroup_counters", return_value=dict(nr_periods=1,nr_throttled=1,throttled_usec=10))
    def test_durable_two_child_ownership_precedes_go_and_same_children_are_reaped(self, _):
        owner, processes = self.make()
        started = owner.start()
        self.assertEqual(started["workers"], 2)
        self.assertEqual(processes.activations, [100, 101])
        self.assertEqual(owner.sample()["identities"], started["identities"])
        with self.assertRaisesRegex(ValueError, "single use"): owner.start()
        self.assertTrue(owner.close()); self.assertTrue(owner.close())
        self.assertEqual(processes.stopped, {100, 101})

    @patch("scripts.research.observations.native.contained_pressure.cgroup_counters", return_value={})
    def test_pre_activation_pin_failure_reaps_exact_owned_children_without_go(self, _):
        owner, processes = self.make(); processes.fail_pin = True
        with self.assertRaises(OSError): owner.start()
        self.assertEqual(processes.activations, [])
        self.assertTrue(owner.close()); self.assertEqual(processes.stopped, {100, 101})

    @patch("scripts.research.observations.native.contained_pressure.cgroup_counters", return_value={})
    def test_generation_change_early_exit_counter_reset_and_deadline_are_rejected(self, _):
        for failure in ("identity", "exit", "reset", "deadline"):
            owner, processes = self.make(); owner.start(); owner.sample()
            if failure == "identity": processes.identity = lambda pid: ("foreign", 1, 1)
            if failure == "exit": processes.stopped.add(100)
            if failure == "reset": processes.cpu[100] = 0
            if failure == "deadline": owner.started_at -= 20000000000
            with self.assertRaises(ValueError): owner.sample()
            self.assertTrue(owner.close())


    @patch("scripts.research.observations.native.contained_pressure.cgroup_counters", return_value={})
    def test_failed_stop_persistence_remains_unconfirmed_and_can_finish_owned_cleanup(self, _):
        owner, processes = self.make(); owner.start()
        with patch.object(owner, "persist", side_effect=OSError("write failed")):
            self.assertFalse(owner.close())
        self.assertFalse(owner.closed)
        self.assertEqual(processes.stopped, {100, 101})
        self.assertTrue(owner.close())



@unittest.skipUnless(sys.platform == "linux" and __import__('os').environ.get('N10_NATIVE_PEER_TESTS') == '1',
                     "opt-in contained two-core Linux pressure ownership")
class NativePressureTests(unittest.TestCase):
    def test_real_children_are_pinned_sampled_and_reaped(self):
        import time
        pressure = ContainedPressure()
        try:
            declaration = pressure.start()
            first = pressure.sample()
            time.sleep(0.15)
            second = pressure.sample()
            self.assertEqual(declaration['workers'], 2)
            self.assertEqual(first['identities'], second['identities'])
            self.assertTrue(all(a > b for a,b in zip(second['cpu_ns'],first['cpu_ns'],strict=True)))
        finally:
            self.assertTrue(pressure.close())
        self.assertTrue(pressure.closed)
