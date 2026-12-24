"use client";

import { useCallback, useEffect, useRef, useState } from "react";
import { registerMedia, unregisterMedia } from "../lib/devices";
import { openMicrophone, type MicChain, type MicSettings, type MicTelemetry } from "../lib/mic-chain";

/**
 * Your own microphone, through the whole input chain and straight back to
 * you, the way Discord's mic check does it: no recording, no waiting.
 *
 * In a call you are deafened (and so muted) for as long as it runs, so you
 * hear only yourself and the room does not hear the test. `hold` does that and
 * puts back what was there.
 */
export function useHearYourself({ inCall, hold, onTelemetry, micError }: {
  inCall: boolean;
  hold?: (active: boolean) => void;
  onTelemetry?: (telemetry: MicTelemetry | null) => void;
  /** What to say when the microphone gives no reason of its own. */
  micError: string;
}) {
  const [hearing, setHearing] = useState(false);
  const [error, setError] = useState("");
  const chainRef = useRef<MicChain | null>(null);
  const audioRef = useRef<HTMLAudioElement | null>(null);
  const holdRef = useRef(hold);
  holdRef.current = hold;
  const telemetryRef = useRef(onTelemetry);
  telemetryRef.current = onTelemetry;
  const heldRef = useRef(false);
  /** Bumped by every stop, so a microphone still opening knows it is too late. */
  const runRef = useRef(0);

  // The loopback is a registered element so it plays on the chosen output.
  useEffect(() => {
    const element = audioRef.current;
    registerMedia(element);
    return () => unregisterMedia(element);
  }, []);

  const attach = (chain: MicChain) => {
    chain.onTelemetry((telemetry) => telemetryRef.current?.(telemetry));
    chainRef.current = chain;
    const element = audioRef.current;
    if (element) {
      element.srcObject = chain.stream;
      void element.play().catch(() => undefined);
    }
  };

  const stop = useCallback(() => {
    runRef.current += 1;
    chainRef.current?.stop();
    chainRef.current = null;
    const element = audioRef.current;
    if (element) {
      element.pause();
      element.srcObject = null;
    }
    if (heldRef.current) {
      heldRef.current = false;
      holdRef.current?.(false);
    }
    setHearing(false);
    telemetryRef.current?.(null);
  }, []);

  useEffect(() => stop, [stop]);

  const toggle = async () => {
    if (hearing) {
      stop();
      return;
    }
    setError("");
    const run = runRef.current;
    setHearing(true);
    if (inCall && holdRef.current) {
      heldRef.current = true;
      holdRef.current(true);
    }
    try {
      const chain = await openMicrophone();
      if (run !== runRef.current) return chain.stop();
      attach(chain);
    } catch (reason) {
      stop();
      setError(reason instanceof Error ? reason.message : micError);
    }
  };

  /** Some changes are part of the capture itself, so the check needs a fresh microphone. */
  const reopen = () => {
    if (!chainRef.current) return;
    chainRef.current.stop();
    chainRef.current = null;
    const run = runRef.current;
    openMicrophone().then((chain) => {
      // The dialog may have closed, or the check stopped, while it opened.
      if (run !== runRef.current) return chain.stop();
      attach(chain);
    }, stop);
  };

  /** A change has to reach the check as well, or you go on hearing the old one. */
  const update = (next: Partial<MicSettings>) => {
    if (next.echoCancellation !== undefined) reopen();
    else chainRef.current?.update(next);
  };

  return { hearing, error, toggle, stop, reopen, update, audioRef, chainRef };
}
