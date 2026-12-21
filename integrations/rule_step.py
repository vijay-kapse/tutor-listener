"""The rule, imported unchanged from the repository, and one function that applies it to one turn's signals.

Shared by listener_core.py (own HTTP client) and the two framework adapters (official Hume integrations).
The question set, context line and signal names come from src/caller.py; the rule from src/caller_rule.py and
caller_rule.json. Set HUME_LISTENER_REPO to point at a different checkout.
"""
from __future__ import annotations

import importlib.util
import json
import os
import sys
from dataclasses import dataclass, field
from pathlib import Path
from typing import Callable, Optional

REPO = Path(os.environ.get("HUME_LISTENER_REPO") or Path(__file__).resolve().parent.parent)


def _load(name: str, path: Path):
    spec = importlib.util.spec_from_file_location(name, path)
    mod = importlib.util.module_from_spec(spec)
    sys.modules[name] = mod
    spec.loader.exec_module(mod)
    return mod


# Loaded by file path under private names: the repo's src/ also has modules called rule.py and hume.py.
caller = _load("_hume_listener_caller", REPO / "src" / "caller.py")
rule = _load("_hume_listener_caller_rule", REPO / "src" / "caller_rule.py")
PARAMS: dict = json.loads((REPO / "caller_rule.json").read_text())
QUESTIONS = caller.CALLER_V2
CONTEXT = caller.CONTEXT_HELPLINE


@dataclass
class Decision:
    action: str                       # keep | watch | handoff | ignore
    why: str
    agent_note: Optional[str]         # the one line for the agent's next reply, or None
    route: Optional[str] = None       # anger | distress | both | None
    priority: bool = False
    signals: Optional[dict] = None    # None when the turn was not scored
    latency: float = 0.0              # seconds spent in judge() (core path only)
    scored: bool = False
    extra: dict = field(default_factory=dict)


class RuleStepper:
    """Per-call state. One instance per call; call step() once per caller turn, in order.

    `signals` is what the rule reads (to_system, upset, and for the distress route frightened and tearful), or
    None when the turn could not be read: then nothing changes, nothing is injected, and the state is untouched.
    `reasked` says the phone agent had to re-ask for this turn; the count is cumulative over the call."""

    def __init__(self, params: Optional[dict] = None):
        self.params = params or PARAMS
        self.state = rule.new_state2()
        self.n_reprompts = 0
        self.turn = 0

    def step(self, signals: Optional[dict], reasked: bool = False, why_unscored: str = "no reading") -> Decision:
        self.turn += 1
        if reasked:
            self.n_reprompts += 1
        if signals is not None and ("to_system" not in signals or "upset" not in signals):
            signals = None                      # the rule cannot run without these two
        out = rule.decide2(signals, self.n_reprompts, self.state, self.params, turn=self.turn)
        if signals is None:
            out = dict(out, why=f"not scored ({why_unscored})")
        return Decision(action=out["action"], why=out["why"], agent_note=out["agent_note"], route=out.get("route"),
                        priority=bool(out.get("priority")), signals=signals, scored=signals is not None)
