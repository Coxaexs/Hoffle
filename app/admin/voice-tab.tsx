"use client";

import { useEffect, useRef, useState } from "react";
import { ArrowUp, Loader2, Plus, Trash2 } from "lucide-react";
import type { AdminVoiceRoom, AdminVoiceState } from "@/lib/admin-tools";
import type { LiveKitCheck } from "@/lib/livekit-admin";
import { MAX_VOICE_REGIONS } from "@/lib/voice-regions";
import { apiFetch } from "../lib/client";

interface Row {
  key: number;
  id?: string;
  name: string;
  url: string;
  highCapacity?: boolean;
  maxPeople?: number;
}

const CHECK_TEXT: Record<LiveKitCheck, string> = {
  ok: "✓ Works",
  "wrong-key": "✕ It answers, but refuses this Hoffle's key",
  "no-answer": "✕ No LiveKit answers there",
  "no-keys": "✕ No LiveKit key is set on this Hoffle",
};

const message = (cause: unknown, fallback: string) => (cause instanceof Error ? cause.message : fallback);

/** Admin → Voice rooms: the instance's voice servers, and which one each room uses. */
export function VoiceTab() {
  const [state, setState] = useState<AdminVoiceState | null>(null);
  const [rows, setRows] = useState<Row[]>([]);
  const [checks, setChecks] = useState<Record<number, string>>({});
  const [busy, setBusy] = useState("");
  const [status, setStatus] = useState("");
  const [error, setError] = useState("");
  const nextKey = useRef(0);

  function show(next: AdminVoiceState) {
    setState(next);
    setRows(next.regions.map((region) => ({ ...region, key: (nextKey.current += 1) })));
    setChecks({});
  }

  useEffect(() => {
    apiFetch<AdminVoiceState>("/api/admin/voice")
      .then(show)
      .catch((cause) => setError(message(cause, "Could not load voice rooms.")));
  }, []);

  async function act(what: string, run: () => Promise<void>, fallback: string) {
    setBusy(what);
    setStatus("");
    setError("");
    try {
      await run();
    } catch (cause) {
      setError(message(cause, fallback));
    } finally {
      setBusy("");
    }
  }

  const save = () =>
    act(
      "save",
      async () => {
        const regions = rows.map(({ id, name, url, highCapacity, maxPeople }) => ({
          id,
          name,
          url,
          ...(highCapacity ? { highCapacity: true } : {}),
          ...(typeof maxPeople === "number" ? { maxPeople } : {}),
        }));
        show(await apiFetch<AdminVoiceState>("/api/admin/voice/regions", { method: "PUT", body: JSON.stringify({ regions }) }));
        setStatus("Saved. People use it from their next join.");
      },
      "Could not save the voice servers.",
    );

  const reset = () =>
    act(
      "save",
      async () => {
        show(await apiFetch<AdminVoiceState>("/api/admin/voice/regions", { method: "DELETE" }));
        setStatus("Using the addresses from the server's settings file again.");
      },
      "Could not go back.",
    );

  const check = (row: Row) =>
    act(
      `check-${row.key}`,
      async () => {
        const { result } = await apiFetch<{ result: LiveKitCheck }>("/api/admin/voice/regions", {
          method: "POST",
          body: JSON.stringify({ url: row.url }),
        });
        setChecks((now) => ({ ...now, [row.key]: CHECK_TEXT[result] }));
      },
      "Could not check that server.",
    );

  const move = (room: AdminVoiceRoom, region: string) =>
    act(
      room.id,
      async () => {
        const { rooms } = await apiFetch<{ rooms: AdminVoiceRoom[] }>("/api/admin/voice", {
          method: "PATCH",
          body: JSON.stringify({ channelId: room.id, region }),
        });
        setState((now) => now && { ...now, rooms });
      },
      "Could not move that room.",
    );

  function edit(key: number, change: Partial<Row>) {
    setRows((now) => now.map((row) => (row.key === key ? { ...row, ...change } : row)));
    if (change.url !== undefined) setChecks(({ [key]: _old, ...rest }) => rest);
    setStatus("");
  }

  if (!state) {
    return error ? (
      <p className="admin-error">{error}</p>
    ) : (
      <div className="portal-loading">
        <Loader2 size={24} className="animate-spin" /> Loading…
      </div>
    );
  }

  return (
    <>
      <section className="portal-card admin-section">
        <h2>Voice servers</h2>
        <p className="admin-muted">
          The LiveKit servers your voice rooms can use. The first one is what “Automatic” picks. With none, people connect
          directly to each other, which is fine for small groups. Every server must run with the same key as this Hoffle.
        </p>
        {!state.keys && (
          <p className="admin-error">
            This Hoffle has no LiveKit key yet, so voice stays direct. Set LIVEKIT_API_KEY and LIVEKIT_API_SECRET in .env.
          </p>
        )}
        <ul className="admin-regions">
          {rows.map((row, index) => (
            <li key={row.key}>
              <input
                className="admin-input"
                aria-label={`Name of voice server ${index + 1}`}
                placeholder="Frankfurt"
                maxLength={40}
                value={row.name}
                onChange={(event) => edit(row.key, { name: event.target.value })}
              />
              <input
                className="admin-input admin-region-url"
                aria-label={`Address of voice server ${index + 1}`}
                placeholder="wss://voice.example.com"
                spellCheck={false}
                autoCapitalize="off"
                value={row.url}
                onChange={(event) => edit(row.key, { url: event.target.value })}
              />
              <label className="admin-muted" style={{ display: "inline-flex", alignItems: "center", gap: 6, fontSize: 12, whiteSpace: "nowrap" }}>
                <input
                  type="checkbox"
                  checked={Boolean(row.highCapacity)}
                  onChange={(event) => edit(row.key, { highCapacity: event.target.checked })}
                />
                High capacity (50+ / home)
              </label>
              <button className="portal-btn admin-small" type="button" disabled={Boolean(busy) || !row.url.trim()} onClick={() => void check(row)}>
                {busy === `check-${row.key}` ? "Checking…" : "Check"}
              </button>
              {index === 0 ? (
                <span className="admin-badge">Automatic</span>
              ) : (
                <button
                  className="portal-btn admin-small"
                  type="button"
                  onClick={() => {
                    setRows((now) => [row, ...now.filter((other) => other.key !== row.key)]);
                    setStatus("");
                  }}
                >
                  <ArrowUp size={13} /> Make automatic
                </button>
              )}
              <button
                className="portal-btn danger admin-small"
                type="button"
                aria-label={`Remove ${row.name || `voice server ${index + 1}`}`}
                onClick={() => {
                  setRows((now) => now.filter((other) => other.key !== row.key));
                  setStatus("");
                }}
              >
                <Trash2 size={13} />
              </button>
              {checks[row.key] && (
                <span className="admin-muted admin-region-check" role="status">
                  {checks[row.key]}
                </span>
              )}
            </li>
          ))}
        </ul>
        <div className="admin-actions">
          <button
            className="portal-btn"
            type="button"
            disabled={rows.length >= MAX_VOICE_REGIONS}
            onClick={() => setRows((now) => [...now, { key: (nextKey.current += 1), name: "", url: "" }])}
          >
            <Plus size={14} /> Add a voice server
          </button>
          <button className="portal-btn primary" type="button" disabled={Boolean(busy) || !rows.length} onClick={() => void save()}>
            {busy === "save" ? "Saving…" : "Save"}
          </button>
          {state.source === "saved" && (
            <button className="portal-btn" type="button" disabled={Boolean(busy)} onClick={() => void reset()}>
              Use the .env addresses instead
            </button>
          )}
        </div>
        {error && (
          <p className="admin-error" role="alert">
            {error}
          </p>
        )}
        {status && (
          <p className="admin-muted" role="status">
            {status}
          </p>
        )}
      </section>

      {state.regions.length > 0 && state.rooms.length > 0 && (
        <section className="portal-card admin-section">
          <h2>Rooms</h2>
          <p className="admin-muted">Which voice server each room uses. A room on a server you remove goes back to Automatic.</p>
          <div className="admin-table-wrap">
            <table className="admin-table">
              <thead>
                <tr>
                  <th>Room</th>
                  <th>Server</th>
                  <th>Voice server</th>
                </tr>
              </thead>
              <tbody>
                {state.rooms.map((room) => (
                  <tr key={room.id}>
                    <td>
                      <strong>🔊 {room.name}</strong>
                    </td>
                    <td>{room.server}</td>
                    <td>
                      <select
                        value={room.region}
                        disabled={busy === room.id}
                        onChange={(event) => void move(room, event.target.value)}
                        aria-label={`Voice server for ${room.name}`}
                      >
                        <option value="auto">Automatic ({state.regions[0].name})</option>
                        {state.regions.map((region) => (
                          <option key={region.id} value={region.id}>
                            {region.name}
                          </option>
                        ))}
                      </select>
                      {busy === room.id && <Loader2 size={13} className="animate-spin" />}
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </section>
      )}
    </>
  );
}
