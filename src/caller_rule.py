"""The hand-off rule for a caller talking to an automated phone agent.

Two signals do two different jobs. The phone system's own re-prompt count says the system is
struggling. Hume's answer to "How upset does the speaker sound?" says the caller is audibly
upset. The rule hands the caller to a person when the caller sounds upset now, or sounds
irritated while the system keeps struggling or for two scored turns running. It runs turn by
turn and only looks backwards, so it can run live.

    state = new_state()
    out = decide(hume_signals, n_reprompts, state, P)     # for each caller turn, in order

`hume_signals` is caller.signals(response), or None for a turn too short to score (under 1 s).
"""
ACTIONS = ("keep", "watch", "handoff", "ignore")

# The one line injected into the AI phone agent's context for its next reply (None = nothing is injected).
# {n} is the re-prompt count. web/api/_lib/rule.js holds the same texts; caller_parity_check.py compares them.
AGENT_NOTES = {
    "keep_reasked": "The caller still sounds calm after {n} re-asks. Stay with them, and change approach: offer two choices or ask for one detail at a time.",
    "watch": "The caller is starting to sound irritated. Do not offer a transfer and do not mention how they sound. Stop re-asking: confirm what you already have in one sentence and take the next step yourself.",
    "handoff": "The caller sounds upset. Stop the task now. Do not ask whether they want a person. Say in one sentence that you are bringing a person onto the line and that the person will already have what was collected.",
    "ignore": "No speech to the system was heard on that turn. Do not count it as a failed attempt. Ask the question once more.",
}


def agent_note(action, n, P):
    if action == "keep":
        return AGENT_NOTES["keep_reasked"].format(n=n) if n >= P["strikes"] else None
    return AGENT_NOTES.get(action)


def new_state():
    return {"prev_warm": False, "handed": False, "handed_turn": None, "scored": 0}


def decide(h, n_reprompts, state, P, turn=None):
    n = int(n_reprompts or 0)
    if h is None:                                   # too short to score: nothing changes
        return {"action": "keep", "why": "turn under one second, not scored", "heat": None, "agent_note": None}
    if h["to_system"] < P["sys_lo"]:                # no usable speech: do not let it count
        return {"action": "ignore", "why": "no speech to the system heard", "heat": round(h["upset"], 2),
                "agent_note": agent_note("ignore", n, P)}
    heat = h["upset"]
    state["scored"] += 1
    if heat >= P["hot"]:
        action, why = "handoff", f"sounds upset now ({heat:.2f} of 4, line {P['hot']:.2f})"
    elif heat >= P["warm"] and n >= P["strikes"]:
        action, why = "handoff", f"sounds irritated ({heat:.2f}) and the system has re-asked {n} times (line {P['strikes']})"
    elif heat >= P["warm"] and state["prev_warm"]:
        action, why = "handoff", f"sounds irritated on two scored turns running ({heat:.2f}, line {P['warm']:.2f})"
    elif heat >= P["warm"]:
        action, why = "watch", f"sounds irritated ({heat:.2f}); one more like this hands off"
    else:
        action, why = "keep", f"sounds calm ({heat:.2f})" + (f", although the system has re-asked {n} times" if n >= P["strikes"] else "")
    state["prev_warm"] = heat >= P["warm"]
    if action == "handoff" and not state["handed"]:
        state["handed"], state["handed_turn"] = True, turn
    return {"action": action, "why": why, "heat": round(heat, 2), "agent_note": agent_note(action, n, P)}


def run_call(turns, P, hume_of):
    """turns: index rows of one call in order. hume_of: clip -> signals (missing = not scored).
    Returns per-turn outputs and the call summary used by the review queue."""
    st = new_state()
    outs = []
    for t in turns:
        outs.append(dict(decide(hume_of.get(t["clip"]), t["n_reprompts"], st, P, turn=t["turn"]), clip=t["clip"], turn=t["turn"]))
    heats = sorted((o["heat"] for o in outs if o["heat"] is not None and o["action"] != "ignore"), reverse=True)
    top2 = sum(heats[:2]) / len(heats[:2]) if heats else 0.0
    return outs, {"handed": st["handed"], "handed_turn": st["handed_turn"], "scored": st["scored"],
                  "peak": heats[0] if heats else None, "queue_score": round(top2, 3)}



# ---- The second route (PREREG step 6, change 4): a caller who sounds frightened or tearful.
# decide() above is not touched. decide2() calls it first, then applies this route on top. The route needs the
# CALLER_V2 answers `frightened` and `tearful` in h; without them decide2 returns decide()'s decision unchanged.
DISTRESS_NOTES = {
    "handoff": "The caller sounds distressed. Stop the task now. Do not ask. Tell them calmly that a person is coming onto the line right away and will already have the details.",
    "watch": "The caller is starting to sound distressed. Slow down, use short calm sentences, confirm what you already have, and take the next step yourself.",
}


def new_state2():
    s = new_state()
    s["d_run"] = 0          # scored turns running with kind heat at or over distress_watch (kept apart from prev_warm)
    return s


def decide2(h, n_reprompts, state, P, turn=None):
    out = dict(decide(h, n_reprompts, state, P, turn=turn))
    anger = out["action"] if out["action"] in ("watch", "handoff") else None
    out.update({"route": "anger" if anger else None, "priority": False, "kind_heat": None})
    if h is None or "frightened" not in h or "tearful" not in h:
        return out                                  # unscored turn, or no distress answers: nothing changes
    if h["to_system"] < P["sys_lo"]:
        state["d_run"] = 0                          # a gated-out turn breaks the run
        return out
    k = max(h["frightened"], h["tearful"])
    out["kind_heat"] = round(k, 2)
    run = state.get("d_run", 0) + 1 if k >= P["distress_watch"] else 0
    state["d_run"] = run
    if k >= P["distress_line"]:
        action, why = "handoff", f"sounds frightened or tearful now ({k:.2f}, line {P['distress_line']:.2f})"
    elif run >= 2:
        action, why = "handoff", f"sounds frightened or tearful, two scored turns running ({k:.2f}, line {P['distress_watch']:.2f})"
    elif run == 1:
        action, why = "watch", f"sounds frightened or tearful ({k:.2f}); one more like this hands off"
    else:
        return out
    if action == "watch" and out["action"] == "handoff":
        return out                                  # the anger route already hands off; its wording stands
    d_note = DISTRESS_NOTES[action]
    out.update({"action": action, "why": why, "agent_note": d_note, "route": "both" if anger else "distress",
                "priority": action == "handoff"})
    if action == "handoff" and not state["handed"]:
        state["handed"], state["handed_turn"] = True, turn
    return out


def run_call2(turns, P, hume_of):
    """run_call with decide2. hume_of must hold CALLER_V2 signals for the distress route to act."""
    st = new_state2()
    outs = []
    for t in turns:
        outs.append(dict(decide2(hume_of.get(t["clip"]), t["n_reprompts"], st, P, turn=t["turn"]), clip=t["clip"], turn=t["turn"]))
    heats = sorted((o["heat"] for o in outs if o["heat"] is not None and o["action"] != "ignore"), reverse=True)
    top2 = sum(heats[:2]) / len(heats[:2]) if heats else 0.0
    return outs, {"handed": st["handed"], "handed_turn": st["handed_turn"], "scored": st["scored"],
                  "peak": heats[0] if heats else None, "queue_score": round(top2, 3),
                  "priority": any(o["priority"] for o in outs)}


# The comparison rules: what a phone system can do without hearing the caller.
def run_counter_rule(turns, N):
    for t in turns:
        if (t["n_reprompts"] or 0) >= N:
            return t["turn"]
    return None


def run_score_rule(turns, score_of, thr):
    for t in turns:
        s = score_of.get(t["clip"])
        if s is not None and s >= thr:
            return t["turn"]
    return None
