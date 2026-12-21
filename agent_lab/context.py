"""Incrementally retained task state and explicit model context projections."""

import copy

from agent_lab.experiments import canonical


def project_context(state, policy):
    if policy in ("full", "relevance"):
        return copy.deepcopy(state.messages)
    if policy != "retained":
        raise ValueError("Unknown context policy")
    completed = [
        [entry["name"], entry["arguments"], entry["result"]]
        for entry in state.working_memory
    ]
    # Runtime-check feedback since the model's last reply is not a tool result,
    # so it is projected explicitly.
    last_reply = max(
        (i for i, m in enumerate(state.messages) if m["role"] == "assistant"),
        default=0,
    )
    return [
        copy.deepcopy(state.messages[0]),
        {
            "role": "user",
            "content": "Completed tools (name, args, result). No repeats.\n"
            + canonical({"completed": completed}),
        },
        *(
            copy.deepcopy(m)
            for m in state.messages[last_reply + 1 :]
            if m.get("feedback")
        ),
    ]


def select_input(task, policy):
    value = copy.deepcopy(task["input"])
    if policy == "relevance" and task["category"] == "retrieval":
        value["facts"] = {value["key"]: value["facts"][value["key"]]}
    return value
