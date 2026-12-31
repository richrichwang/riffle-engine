"""Identify a packed policy before it is opened. No engine or skeleton imports.

The header is twelve little-endian 64-bit words (learn.hpp, Meta). Word 5
is the feature mode: 0 exact history, 1 clustered, 2 calibrated. The
header does not record the regret rule, so a signed-regret book can only
be told from a floored one by its SHA-256.
"""
from hashlib import sha256
from pathlib import Path
import struct

MAGIC = 0x334b434150464952
VERSION = 2301
FEATURES = ("priced", "clustered", "calibrated")


class BookMismatch(ValueError):
    """The file is not the policy that was asked for."""


def inspect(path):
    """Return the header fields, byte length and SHA-256 of a packed policy."""
    path = Path(path)
    try:
        data = path.read_bytes()
    except OSError as error:
        raise BookMismatch(f"missing policy {path}: {error.strerror}") from None
    if len(data) < 104:
        raise BookMismatch(f"{path} is too short to be a packed policy ({len(data)} bytes)")
    words = struct.unpack("<12Q", data[:96])
    if words[0] != MAGIC or words[1] != VERSION:
        raise BookMismatch(f"{path} is not a version {VERSION} packed policy "
                           f"(magic {words[0]:#x}, version {words[1]})")
    meta = dict(zip(("seed", "hands", "scale", "feature_mode", "guests", "rows"), words[2:8]))
    if meta["feature_mode"] > 2:
        raise BookMismatch(f"{path} declares unknown feature mode {meta['feature_mode']}")
    if len(data) != 96 + 8 * meta["rows"] + 8:
        raise BookMismatch(f"{path} has {len(data)} bytes, its header implies {104 + 8 * meta['rows']}")
    meta.update(bytes=len(data), sha256=sha256(data).hexdigest(), file=path.name)
    return meta


def require(path, feature_mode, pin=None, label="policy"):
    """Inspect a policy and raise BookMismatch unless it is the one requested."""
    meta = inspect(path)
    if meta["feature_mode"] != feature_mode:
        raise BookMismatch(
            f"{label} needs feature mode {feature_mode} ({FEATURES[feature_mode]}) but {path} is "
            f"mode {meta['feature_mode']} ({FEATURES[meta['feature_mode']]})")
    if pin is not None:
        pin = pin.strip().lower()
        if len(pin) != 64 or any(c not in "0123456789abcdef" for c in pin):
            raise BookMismatch(f"{label} pin is not a 64-digit SHA-256")
        if pin != meta["sha256"]:
            raise BookMismatch(f"{label} pinned to SHA-256 {pin} but {path} is {meta['sha256']}")
    meta["pinned"] = pin is not None
    return meta
