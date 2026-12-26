/** Plain words for the failure signatures of `agent_lab.failures`. */
export const failureWords: Record<string, { name: string; happened: string; response: string }> = {
  "rejected-tool-arguments": {
    name: "A tool refused the request",
    happened:
      "The model asked a tool for something it cannot do. Most often it wanted to replace text that is not in the file exactly once.",
    response: "Ends the run. With feedback, the model is told instead.",
  },
  "edit-target-not-found": {
    name: "No edit matched the file",
    happened:
      "Every edit named text to replace that is not in the file exactly once. The model was told each time, and kept missing until its steps ran out.",
    response: "Tells the model, until the steps run out.",
  },
  "budget-exhausted-after-edit": {
    name: "Changed the code, but not to a fix",
    happened:
      "An edit went through, but no check passed before the steps ran out. The code was broken or still had the bug.",
    response: "Tells the model, until the steps run out.",
  },
  "truncated-malformed-reply": {
    name: "The reply was cut off",
    happened: "The reply used up all the tokens it may have and could not be read.",
    response: "Ends the run.",
  },
  "unregistered-tool": {
    name: "Called a tool that does not exist",
    happened: "The task offers no tools, but the model called one anyway.",
    response: "Ends the run, even when the text of the reply holds the right answer.",
  },
  "completed-without-tools": {
    name: "Finished without doing the work",
    happened: "The model said it was done without reading, changing or checking anything.",
    response: "Accepts the run as finished.",
  },
  "answer-form-violation": {
    name: "Answered in the wrong form",
    happened: "The task asks for a number, and the reply was a sentence.",
    response: "Accepts the answer.",
  },
  "answer-wrapped": {
    name: "Right answer, wrong wrapping",
    happened: "The answer was correct, but sat inside an object that nobody asked for.",
    response: "Accepts the answer.",
  },
  "answer-ignores-tool-result": {
    name: "Ignored the result of its tool",
    happened: "The model wrote its answer before the tool had run, and did not correct it after.",
    response: "Accepts the answer.",
  },
  "incorrect-synthesis": {
    name: "Right steps, wrong answer",
    happened: "Every tool call and result was right, but the model combined them wrongly.",
    response: "Accepts the answer.",
  },
};

export const failureName = (signature: string) => failureWords[signature]!.name;
