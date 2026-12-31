"""Action records with the field names the Riffle player reads."""
from collections import namedtuple

FoldAction = namedtuple("FoldAction", [])
CallAction = namedtuple("CallAction", [])
CheckAction = namedtuple("CheckAction", [])
RaiseAction = namedtuple("RaiseAction", ["amount"])  # street-local total, as in the skeleton
DiscardAction = namedtuple("DiscardAction", ["card"])  # index into the three-card hand
