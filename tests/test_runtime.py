import asyncio
import unittest

from agent_lab.runtime import (
    AgentConfig,
    AgentState,
    Feedback,
    FunctionAdapter,
    Reply,
    ResponseFailure,
    RuntimeFailure,
    SequenceAdapter,
    ToolCall,
    TransientModelError,
    run,
)


class RuntimeTests(unittest.IsolatedAsyncioTestCase):
    async def test_rejected_responses_still_count_inference_work(self):
        def malformed(*args):
            raise ResponseFailure("bad structure", input_tokens=30, output_tokens=20)

        state = AgentState("test")
        with self.assertRaises(ResponseFailure):
            await run(FunctionAdapter(malformed), {}, AgentConfig(), state)
        self.assertEqual(state.input_tokens, 30)
        self.assertEqual(state.output_tokens, 20)
        self.assertEqual(state.model_calls, 1)
        self.assertEqual(state.status, "failed")

    async def test_unknown_failed_request_usage_is_not_zero(self):
        def failed(*args):
            raise RuntimeFailure("transport uncertain")

        state = AgentState("test")
        with self.assertRaises(RuntimeFailure):
            await run(FunctionAdapter(failed), {}, AgentConfig(), state)
        self.assertIsNone(state.input_tokens)
        self.assertIsNone(state.output_tokens)

    async def test_interchangeable_adapters_and_explicit_state(self):
        replies = [Reply(calls=(ToolCall("sum", {"numbers": [2, 3]}),)), Reply("5")]
        for adapter in (
            SequenceAdapter(replies),
            FunctionAdapter(lambda messages, config: replies[len(messages) // 2]),
        ):
            state = AgentState("sum two numbers")
            events = []
            await run(
                adapter,
                {"sum": lambda args: sum(args["numbers"])},
                AgentConfig(),
                state,
                lambda kind, payload, events=events: events.append(kind),
            )
            self.assertEqual(state.output, "5")
            self.assertEqual(state.status, "completed")
            self.assertEqual(state.tool_calls, 1)
            self.assertIn("tool_result", events)

    async def test_budgets_and_nontransient_failure(self):
        state = AgentState("loop")
        adapter = FunctionAdapter(lambda *_: Reply(calls=(ToolCall("echo", {}),)))
        with self.assertRaises(RuntimeFailure):
            await run(adapter, {"echo": lambda _: 1}, AgentConfig(max_steps=2), state)
        self.assertEqual(state.model_calls, 2)
        self.assertEqual(state.status, "failed")
        state = AgentState("unknown tool")
        with self.assertRaises(RuntimeFailure):
            await run(
                SequenceAdapter([Reply(calls=(ToolCall("missing", {}),))]),
                {},
                AgentConfig(),
                state,
            )
        self.assertEqual(state.retries, 0)

    async def test_transient_retry_is_bounded(self):
        count = 0

        def respond(*_):
            nonlocal count
            count += 1
            raise TransientModelError("busy")

        state = AgentState("retry")
        with self.assertRaises(RuntimeFailure):
            await run(
                FunctionAdapter(respond),
                {},
                AgentConfig(max_retries=1, retry_delay=0),
                state,
            )
        self.assertEqual(count, 2)
        self.assertEqual(state.retries, 1)

    async def test_cancellation_propagates(self):
        class WaitingAdapter:
            async def complete(self, messages, config):
                await asyncio.sleep(100)

        state = AgentState("cancel")
        task = asyncio.create_task(run(WaitingAdapter(), {}, AgentConfig(), state))
        await asyncio.sleep(0)
        task.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await task
        self.assertEqual(state.status, "cancelled")

    async def test_cancelled_requests_still_exhaust_original_request_budget(self):
        class Waiting:
            async def complete(self, messages, config):
                await asyncio.sleep(30)

        state = AgentState("cancel budget")
        config = AgentConfig(max_steps=1, max_retries=0)
        task = asyncio.create_task(run(Waiting(), {}, config, state))
        await asyncio.sleep(0)
        task.cancel()
        with self.assertRaises(asyncio.CancelledError):
            await task
        with self.assertRaises(RuntimeFailure):
            await run(SequenceAdapter([Reply("must not run")]), {}, config, state)
        self.assertEqual(state.model_calls, 1)


class FeedbackTests(unittest.IsolatedAsyncioTestCase):
    async def test_cut_off_reply_is_returned_and_counted(self):
        replies = iter(
            [
                ResponseFailure("bad", input_tokens=10, output_tokens=256),
                Reply("done", input_tokens=12, output_tokens=3),
            ]
        )

        def respond(messages, config):
            reply = next(replies)
            if isinstance(reply, Exception):
                raise reply
            return reply

        state = AgentState("task")
        await run(
            FunctionAdapter(respond), {}, AgentConfig(), state, feedback=Feedback()
        )
        self.assertEqual(state.output, "done")
        self.assertEqual((state.steps, state.model_calls), (2, 2))
        self.assertEqual((state.input_tokens, state.output_tokens), (22, 259))
        self.assertEqual(state.messages[1]["feedback"], "malformed-reply")
        self.assertIn("cut off at the 256-token", state.messages[1]["content"])

    async def test_unknown_tool_is_returned_without_running(self):
        state = AgentState("sum")
        adapter = SequenceAdapter(
            [Reply("49", calls=(ToolCall("sum", {}),)), Reply("49")]
        )
        await run(adapter, {}, AgentConfig(), state, feedback=Feedback())
        self.assertEqual((state.output, state.tool_calls), ("49", 0))
        self.assertEqual(state.messages[2]["feedback"], "unknown-tool")
        self.assertIn("No tools are registered", state.messages[2]["content"])

    async def test_rejected_arguments_and_tool_free_completion_are_returned(self):
        def echo(args):
            return args["value"]

        state = AgentState("echo")
        adapter = SequenceAdapter(
            [
                Reply("guess"),
                Reply(calls=(ToolCall("echo", {}),)),
                Reply(calls=(ToolCall("echo", {"value": 7}),)),
                Reply("7"),
            ]
        )
        await run(adapter, {"echo": echo}, AgentConfig(), state, feedback=Feedback())
        self.assertEqual((state.output, state.tool_calls, state.steps), ("7", 2, 4))
        self.assertEqual(state.messages[2]["feedback"], "completion")
        self.assertEqual(state.working_memory[0]["result"]["error"], "KeyError")
        self.assertEqual(state.working_memory[0]["result"]["effect"], "none")

    async def test_feedback_stays_inside_step_budget(self):
        state = AgentState("loop")
        adapter = FunctionAdapter(lambda *_: Reply("never uses tools"))
        with self.assertRaisesRegex(RuntimeFailure, "Step budget"):
            await run(
                adapter,
                {"echo": lambda _: 1},
                AgentConfig(max_steps=3),
                state,
                feedback=Feedback(),
            )
        self.assertEqual(state.model_calls, 3)

    async def test_one_shot_reference_still_ends_on_rejected_arguments(self):
        state = AgentState("echo")
        adapter = SequenceAdapter([Reply(calls=(ToolCall("echo", {}),))])
        with self.assertRaises(KeyError):
            await run(adapter, {"echo": lambda a: a["value"]}, AgentConfig(), state)
        self.assertEqual(state.status, "failed")
