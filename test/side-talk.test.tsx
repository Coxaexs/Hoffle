// @vitest-environment jsdom
import { act, cleanup, fireEvent, render, renderHook, screen } from "@testing-library/react";
import { afterEach, beforeEach, expect, it, vi } from "vitest";
import type { VoiceParticipant } from "@/lib/protocol";
import { LEAN_MS, SIDE_TALK_QUIET_MS } from "@/lib/side-talk";
import { useSideTalk } from "@/app/hooks/use-side-talk";
import { setNoLean } from "@/app/lib/no-lean";
import { createSpeakingStore } from "@/app/lib/speaking-store";
import { LeanButton, SideTalkBar, SideTalkBubble } from "@/app/components/side-talk-parts";
import { expectNoA11yViolations } from "./a11y";

const person = (id: string, more: Partial<VoiceParticipant> = {}) =>
  ({ connectionId: id, id: `u-${id}`, username: id, displayName: id.toUpperCase(), avatar: "", avatarUrl: null, color: "#fff", joinedAt: 0, muted: false, deafened: false, ...more }) as VoiceParticipant;

beforeEach(() => { vi.useFakeTimers({ toFake: ["setTimeout", "clearTimeout", "Date"] }); vi.setSystemTime(1_000_000); });
afterEach(() => { cleanup(); vi.useRealTimers(); localStorage.clear(); setNoLean("u-b", false); });

function setup(seats: VoiceParticipant[], stage = false) {
  const send = vi.fn();
  const speakingStore = createSpeakingStore();
  const view = renderHook((props: { seats: VoiceParticipant[] }) =>
    useSideTalk({ channelId: "room", connectionId: "a", stage, seats: props.seats, send, speakingStore }), { initialProps: { seats } });
  return { ...view, send, speakingStore };
}

it("needs a table to lean away from, and no stage", () => {
  expect(setup([person("a"), person("b")]).result.current.available).toBe(false);
  expect(setup([person("a"), person("b"), person("m", { bot: true })]).result.current.available).toBe(false);
  expect(setup([person("a"), person("b"), person("c")]).result.current.available).toBe(true);
  expect(setup([person("a"), person("b"), person("c")], true).result.current.available).toBe(false);
});

it("sits back up when nobody answers, and does not ask again at once", () => {
  const { result, send, rerender } = setup([person("a"), person("b"), person("c")]);
  act(() => result.current.lean("b"));
  expect(send).toHaveBeenLastCalledWith({ t: "side-talk", action: "lean", to: "b" });
  rerender({ seats: [person("a", { leaningTo: "b", leaningAt: 1 }), person("b"), person("c")] });
  act(() => { vi.advanceTimersByTime(LEAN_MS); });
  expect(send).toHaveBeenLastCalledWith({ t: "side-talk", action: "unlean" });
  rerender({ seats: [person("a"), person("b"), person("c")] });
  send.mockClear();
  act(() => result.current.lean("b"));
  expect(send).not.toHaveBeenCalled();
});

it("ends a side talk only once nobody in it is talking", () => {
  const talk = [person("a", { sideTalk: "1" }), person("b", { sideTalk: "1" }), person("c")];
  const { send, speakingStore } = setup(talk);
  // One long unbroken sentence is not silence, and the table's chatter does not count.
  act(() => speakingStore.set(new Set(["b"])));
  act(() => { vi.advanceTimersByTime(SIDE_TALK_QUIET_MS * 2); });
  expect(send).not.toHaveBeenCalled();
  act(() => speakingStore.set(new Set(["c"])));
  act(() => { vi.advanceTimersByTime(SIDE_TALK_QUIET_MS * 2); });
  expect(send).toHaveBeenCalledWith({ t: "side-talk", action: "leave" });
});

it("uses one key to answer, leave and go back", () => {
  localStorage.setItem("hoffle-lean-key", "KeyG");
  const { send, rerender } = setup([person("a"), person("b", { leaningTo: "a", leaningAt: 1 }), person("c")]);
  const key = () => act(() => { fireEvent.keyDown(window, { code: "KeyG" }); });
  key();
  expect(send).toHaveBeenLastCalledWith({ t: "side-talk", action: "lean", to: "b" });
  rerender({ seats: [person("a", { sideTalk: "1" }), person("b", { sideTalk: "1" }), person("c")] });
  key();
  expect(send).toHaveBeenLastCalledWith({ t: "side-talk", action: "leave" });
  rerender({ seats: [person("a"), person("b"), person("c")] });
  key();
  expect(send).toHaveBeenLastCalledWith({ t: "side-talk", action: "lean", to: "b" });
});

it("does not show someone you said may not lean in to you", () => {
  const { result } = setup([person("a"), person("b", { leaningTo: "a", leaningAt: 1 }), person("c")]);
  expect(result.current.askers).toHaveLength(1);
  act(() => setNoLean("u-b", true));
  expect(result.current.askers).toHaveLength(0);
});

function button(seats: VoiceParticipant[], of = 1) {
  const hook = setup(seats);
  const view = render(<LeanButton sideTalk={hook.result.current} person={seats[of]} />);
  return { ...hook, ...view };
}

it("leans in with one click, and takes it back with the same button", () => {
  const { send } = button([person("a"), person("b"), person("c")]);
  fireEvent.click(screen.getByText("Lean in"));
  expect(send).toHaveBeenLastCalledWith({ t: "side-talk", action: "lean", to: "b" });
  cleanup();
  const waiting = button([person("a", { leaningTo: "b", leaningAt: 1 }), person("b"), person("c")]);
  fireEvent.click(screen.getByText("Waiting…"));
  expect(waiting.send).toHaveBeenLastCalledWith({ t: "side-talk", action: "unlean" });
});

it("turns into the answer when they leaned in first", () => {
  const { send } = button([person("a"), person("b", { leaningTo: "a", leaningAt: 1 }), person("c")]);
  fireEvent.click(screen.getByText(/Lean in too/));
  expect(send).toHaveBeenLastCalledWith({ t: "side-talk", action: "lean", to: "b" });
});

it("has no button where leaning in makes no sense", () => {
  // Two people, yourself, a bot, and someone already in a side talk (their bubble has it).
  expect(button([person("a"), person("b")]).container.innerHTML).toBe("");
  expect(button([person("a"), person("b"), person("c")], 0).container.innerHTML).toBe("");
  expect(button([person("a"), person("m", { bot: true }), person("c"), person("d")]).container.innerHTML).toBe("");
  expect(button([person("a"), person("b", { sideTalk: "1" }), person("c", { sideTalk: "1" })]).container.innerHTML).toBe("");
});

function bubble(seats: VoiceParticipant[]) {
  const hook = setup(seats);
  const ui = () => <SideTalkBubble id="1" sideTalk={hook.result.current} participants={seats} connectionId="a"><i>people</i></SideTalkBubble>;
  const view = render(ui());
  return { ...hook, container: view.container, again: () => view.rerender(ui()) };
}

it("joins when someone else's bubble is clicked, and has their volume from the table", () => {
  const { send } = bubble([person("a"), person("b", { sideTalk: "1" }), person("c", { sideTalk: "1" })]);
  fireEvent.click(screen.getByText("people"));
  expect(send.mock.calls).toEqual([[{ t: "side-talk", action: "lean", to: "b" }]]);
  expect((screen.getByRole("slider") as HTMLInputElement).value).toBe("35");
});

it("turns side talks down further than a side talk turns the table down", () => {
  const table = setup([person("a"), person("b", { sideTalk: "1" }), person("c", { sideTalk: "1" })]);
  expect([...table.result.current.quiet]).toEqual(["b", "c"]);
  expect(table.result.current.quietLevel).toBe(35);
  const away = setup([person("a", { sideTalk: "1" }), person("b", { sideTalk: "1" }), person("c")]);
  expect(away.result.current.quietLevel).toBe(60);
});

it("keeps someone you refused at a distance when they walk into your side talk", () => {
  const { result } = setup([person("a", { sideTalk: "1" }), person("b", { sideTalk: "1" }), person("c", { sideTalk: "1" })]);
  expect(result.current.quiet.size).toBe(0);
  act(() => setNoLean("u-b", true));
  expect([...result.current.quiet]).toEqual(["b"]);
});

it("offers to gather the table only to whoever runs it, and only while there is a side talk", () => {
  const talk = [person("b", { sideTalk: "1" }), person("c", { sideTalk: "1" })];
  expect(setup([person("a"), ...talk]).result.current.canGather).toEqual([]);
  expect(setup([person("a", { runsTable: true }), person("b"), person("c")]).result.current.canGather).toEqual([]);
  const { result, send } = setup([person("a", { runsTable: true }), ...talk]);
  render(<SideTalkBar sideTalk={result.current} />);
  fireEvent.click(screen.getByText("Gather the table"));
  expect(send).toHaveBeenLastCalledWith({ t: "side-talk", action: "gather" });
});

it("tells the people called back who did it, and nobody else", () => {
  const boss = (at?: number) => person("b", { runsTable: true, gatheredAt: at });
  // Joining a room where it happened earlier says nothing.
  const { result, rerender } = setup([person("a", { sideTalk: "1" }), boss(500), person("c", { sideTalk: "1" })]);
  expect(result.current.gatheredBy).toBe("");
  rerender({ seats: [person("a"), boss(900), person("c")] });
  expect(result.current.gatheredBy).toBe("B");
  act(() => { vi.advanceTimersByTime(6000); });
  expect(result.current.gatheredBy).toBe("");
  rerender({ seats: [person("a"), boss(1200), person("c")] });
  expect(result.current.gatheredBy).toBe("");
});

it("carries the table's level and the way back in your own bubble", async () => {
  const { container, send, again } = bubble([person("a", { sideTalk: "1" }), person("b", { sideTalk: "1" }), person("c")]);
  const slider = screen.getByRole("slider") as HTMLInputElement;
  expect(slider.value).toBe("60");
  fireEvent.change(slider, { target: { value: "35" } });
  again();
  expect(slider.value).toBe("35");
  expect(localStorage.getItem("hoffle-side-table-level")).toBe("35");
  fireEvent.click(screen.getByText("people"));
  expect(send).not.toHaveBeenCalled();
  fireEvent.click(screen.getByText("Back to the table"));
  expect(send).toHaveBeenCalledWith({ t: "side-talk", action: "leave" });
  vi.useRealTimers();
  await expectNoA11yViolations(container);
});

it("shows the bar only while you are away from the table", () => {
  const at = setup([person("a"), person("b"), person("c")]);
  expect(render(<SideTalkBar sideTalk={at.result.current} />).container.innerHTML).toBe("");
  cleanup();
  const { result } = setup([person("a", { sideTalk: "1" }), person("b", { sideTalk: "1" }), person("c")]);
  render(<SideTalkBar sideTalk={result.current} />);
  expect(screen.getByText("Back to the table")).toBeTruthy();
});
