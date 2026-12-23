"""Reject duplicate keys in owned browser observations."""


def strict_object(pairs):
    result = {}
    for key, value in pairs:
        if key in result:
            raise ValueError("duplicate browser message key")
        result[key] = value
    return result
