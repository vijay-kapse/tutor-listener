"""The question set. Order is part of the request: Hume answers all questions in one
inference, so an answer can change when questions are added, removed or reordered.

No question asks about feelings (Hume terms 4.2(m): no emotion inference in education)
and none asks how native the speaker sounds. Each one maps to an action in the rule.
"""
from collections import OrderedDict

FIVE = ["Not at all", "2", "3", "4", "Extremely"]

V0 = OrderedDict([
    ("clear_recording", {
        "type": "noul",
        "instructions": "Is the recording clear enough to judge the speech?",
        "criteria": {"true": "The speech can be heard without effort.",
                     "false": "Noise, distortion or very low volume gets in the way."},
    }),
    ("understand", {
        "type": "score",
        "instructions": "How easy is this speech to understand?",
        "criteria": FIVE,
    }),
    ("words_clear", {
        "type": "noul",
        "instructions": "Is every word in the script said clearly enough to recognise?",
        "criteria": {"true": "Every word can be recognised.",
                     "false": "At least one word is hard to recognise. Judge only whether the words can be recognised, not how native the speaker sounds."},
    }),
    ("pace", {
        "type": "choice",
        "instructions": "How fast is the speaker talking?",
        "criteria": [{"name": "Slow"}, {"name": "Moderate"}, {"name": "Fast"}, {"name": "Unsure"}],
    }),
    ("pause", {
        "type": "noul",
        "instructions": "Does the speaker stop or hesitate inside the sentence?",
    }),
    ("monotone", {
        "type": "noul",
        "instructions": "Does the speaker sound monotone?",
    }),
    ("effort", {
        "type": "score",
        "instructions": "How much effort does a listener need to follow this speech?",
        "criteria": ["None at all", "2", "3", "4", "A great deal"],
    }),
])


def context_for(script):
    s = script.strip().lower()
    s = s[:1].upper() + s[1:]
    return f"Script: {s}\nSpeaker: An adult practising spoken English by reading the script aloud."


# V1: the "clear enough to judge" wording fell more for an inserted pause than for real noise
# (results/private/interventions.json), so it is replaced by a direct question about noise.
V1 = OrderedDict([
    ("noise", {
        "type": "noul",
        "instructions": "Is there background noise or hiss over the speech?",
    }),
] + [(k, v) for k, v in V0.items() if k != "clear_recording"])


# Exploratory only (not part of the frozen request): the same set for speech with no script.
V1_FREE = OrderedDict((k, ({**v, "instructions": "Is every word said clearly enough to recognise?"} if k == "words_clear" else v))
                      for k, v in V1.items())
FREE_CONTEXT = "Speaker: An adult practising spoken English."
