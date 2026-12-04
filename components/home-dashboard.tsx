"use client";

import QRCode from "qrcode";
import Image from "next/image";
import { useCallback, useEffect, useRef, useState } from "react";
import type { ReactNode } from "react";

type IconName = "send" | "devices" | "history" | "arrow" | "plus" | "file" | "image" | "video" | "close" | "shield" | "copy" | "link" | "check" | "refresh";
type SelectedFile = { id: string; file: File };
type IncomingFile = { name: string; type: string; size: number; blob: Blob };
type SignalKind = "join" | "offer" | "answer" | "ice";
type IncomingAssembly = { name: string; type: string; size: number; chunks: BlobPart[]; received: number };
type ApprovedManifest = { id: string; files: { name: string; size: number; type: string }[]; nextIndex: number };
type HistoryItem = { id: string; direction: "sent" | "received"; files: string[]; total: number; at: number };

function Icon({ name, size = 20 }: { name: IconName; size?: number }) {
  const common = { width: size, height: size, viewBox: "0 0 24 24", fill: "none", stroke: "currentColor", strokeWidth: 1.8, strokeLinecap: "round" as const, strokeLinejoin: "round" as const, "aria-hidden": true as const };
  const paths: Record<IconName, ReactNode> = {
    send: <><path d="m22 2-7 20-4-9-9-4Z"/><path d="M22 2 11 13"/></>,
    devices: <><rect x="3" y="4" width="13" height="15" rx="2"/><path d="M7 16h5M19 8h2v12h-8v-1"/></>,
    history: <><path d="M3 12a9 9 0 1 0 2.6-6.4L3 8"/><path d="M3 3v5h5M12 7v5l3 2"/></>,
    arrow: <><path d="M5 12h14M13 6l6 6-6 6"/></>,
    plus: <><path d="M12 5v14M5 12h14"/></>,
    file: <><path d="M14 2H6a2 2 0 0 0-2 2v16a2 2 0 0 0 2 2h12a2 2 0 0 0 2-2V8Z"/><path d="M14 2v6h6M8 13h8M8 17h8"/></>,
    image: <><rect x="3" y="3" width="18" height="18" rx="2"/><circle cx="8.5" cy="8.5" r="1.5"/><path d="m21 15-5-5L5 21"/></>,
    video: <><rect x="3" y="5" width="13" height="14" rx="2"/><path d="m16 10 5-3v10l-5-3"/></>,
    close: <><path d="m18 6-12 12M6 6l12 12"/></>,
    shield: <><path d="M12 22s8-4 8-11V5l-8-3-8 3v6c0 7 8 11 8 11Z"/><path d="m9 12 2 2 4-4"/></>,
    copy: <><rect x="8" y="8" width="13" height="13" rx="2"/><path d="M16 8V5a2 2 0 0 0-2-2H5a2 2 0 0 0-2 2v9a2 2 0 0 0 2 2h3"/></>,
    link: <><path d="M10 13a5 5 0 0 0 7.1 0l3-3A5 5 0 0 0 13 2.9l-1.7 1.7"/><path d="M14 11a5 5 0 0 0-7.1 0l-3 3A5 5 0 0 0 11 21.1l1.7-1.7"/></>,
    check: <><path d="m5 12 4 4L19 6"/></>,
    refresh: <><path d="M20 7v5h-5M4 17v-5h5"/><path d="M5.6 9A7 7 0 0 1 18 6l2 6M4 12l2 6a7 7 0 0 0 12.4-3"/></>,
  };
  return <svg {...common}>{paths[name]}</svg>;
}

function formatBytes(bytes: number) {
  if (bytes === 0) return "0 B";
  const units = ["B", "KB", "MB", "GB"];
  const index = Math.min(Math.floor(Math.log(bytes) / Math.log(1024)), units.length - 1);
  return `${(bytes / 1024 ** index).toFixed(index === 0 ? 0 : 1)} ${units[index]}`;
}

function fileIcon(file: File) { return file.type.startsWith("image/") ? "image" : file.type.startsWith("video/") ? "video" : "file"; }
function makeId() { return typeof crypto !== "undefined" && "randomUUID" in crypto ? crypto.randomUUID() : `${Date.now()}-${Math.random()}`; }

export function HomeDashboard() {
  const inputRef = useRef<HTMLInputElement>(null);
  const peerRef = useRef<RTCPeerConnection | null>(null);
  const channelRef = useRef<RTCDataChannel | null>(null);
  const pollingRef = useRef(false);
  const cursorRef = useRef(0);
  const participantRef = useRef("");
  const ownerRef = useRef(false);
  const sessionRef = useRef("");
  const channelReadyRef = useRef(false);
  const pendingIceRef = useRef<RTCIceCandidateInit[]>([]);
  const assemblyRef = useRef<IncomingAssembly | null>(null);
  const approvedManifestRef = useRef<ApprovedManifest | null>(null);
  const incomingRef = useRef<string | null>(null);
  const sendingRef = useRef(false);
  const cancelledRef = useRef(false);
  const iceServersRef = useRef<RTCIceServer[]>([{ urls: "stun:stun.l.google.com:19302" }, { urls: "stun:stun1.l.google.com:19302" }]);

  const [files, setFiles] = useState<SelectedFile[]>([]);
  const [dragging, setDragging] = useState(false);
  const [sessionId, setSessionId] = useState("");
  const [inviteUrl, setInviteUrl] = useState("");
  const [qrCode, setQrCode] = useState("");
  const [localHostInvite, setLocalHostInvite] = useState(false);
  const [joinInput, setJoinInput] = useState("");
  const [connection, setConnection] = useState<"idle" | "waiting" | "connecting" | "connected" | "failed">("idle");
  const [connectionText, setConnectionText] = useState("");
  const [error, setError] = useState("");
  const [copyLabel, setCopyLabel] = useState("Copy invite link");
  const [incoming, setIncoming] = useState<{ id: string; files: { name: string; size: number; type: string }[]; total: number } | null>(null);
  const [transfer, setTransfer] = useState<{ id: string; direction: "sending" | "receiving"; state: "sending" | "complete" | "cancelled"; total: number; done: number } | null>(null);
  const [received, setReceived] = useState<IncomingFile[]>([]);
  const [history, setHistory] = useState<HistoryItem[]>([]);
  const transferRef = useRef(transfer);
  const sendSelectedRef = useRef<(id: string) => Promise<void>>(async () => undefined);
  const channelMessageRef = useRef<(event: MessageEvent) => void>(() => undefined);
  const outgoingHistoryRef = useRef(new Map<string, { files: string[]; total: number }>());

  useEffect(() => {
    let storedHistory: HistoryItem[] = [];
    try {
      const stored = localStorage.getItem("crossdrop-transfer-history");
      if (stored) storedHistory = JSON.parse(stored) as HistoryItem[];
    } catch { /* Ignore unavailable or invalid local history. */ }
    const timer = window.setTimeout(() => setHistory(storedHistory), 0);
    return () => window.clearTimeout(timer);
  }, []);

  const recordHistory = useCallback((item: HistoryItem) => {
    setHistory((current) => {
      if (current.some((entry) => entry.id === item.id)) return current;
      const next = [item, ...current].slice(0, 40);
      try { localStorage.setItem("crossdrop-transfer-history", JSON.stringify(next)); } catch { /* History is optional when storage is full or disabled. */ }
      return next;
    });
  }, []);

  const postSignal = useCallback(async (kind: SignalKind, payload: unknown) => {
    const response = await fetch(`/api/sessions/${sessionRef.current}/events`, {
      method: "POST", headers: { "Content-Type": "application/json" },
      body: JSON.stringify({ participantId: participantRef.current, kind, payload }),
    });
    if (!response.ok) throw new Error((await response.json().catch(() => null))?.error ?? "Could not signal the other device.");
  }, []);

  const sendMessage = useCallback((message: Record<string, unknown>) => {
    const channel = channelRef.current;
    if (!channel || channel.readyState !== "open") throw new Error("The device connection was interrupted. Reconnect and try again.");
    channel.send(JSON.stringify(message));
  }, []);

  const finishPeer = useCallback(() => {
    pollingRef.current = false;
    channelReadyRef.current = false;
    sendingRef.current = false;
    cancelledRef.current = true;
    channelRef.current?.close();
    peerRef.current?.close();
    channelRef.current = null;
    peerRef.current = null;
    pendingIceRef.current = [];
    assemblyRef.current = null;
    approvedManifestRef.current = null;
    incomingRef.current = null;
  }, []);

  const downloadFile = useCallback((file: IncomingFile) => {
    const url = URL.createObjectURL(file.blob);
    const anchor = document.createElement("a");
    anchor.href = url;
    anchor.download = file.name.replace(/[\\/\0]/g, "_") || "shared-file";
    document.body.append(anchor);
    anchor.click();
    anchor.remove();
    window.setTimeout(() => URL.revokeObjectURL(url), 60_000);
  }, []);

  const handleChannelMessage = useCallback((event: MessageEvent) => {
    const channel = channelRef.current;
    if (typeof event.data !== "string") {
      const current = assemblyRef.current;
      const chunkSize = event.data instanceof ArrayBuffer ? event.data.byteLength : event.data instanceof Blob ? event.data.size : Number.POSITIVE_INFINITY;
      if (!current || chunkSize > 64 * 1024) {
        if (current) setError("The other device sent an invalid file chunk. Transfer stopped.");
        assemblyRef.current = null;
        return;
      }
      const chunk = event.data instanceof Blob ? event.data : new Blob([event.data as BlobPart]);
      current.chunks.push(chunk);
      current.received += chunk.size;
      setTransfer((value) => value ? { ...value, done: Math.min(value.total, value.done + chunk.size) } : value);
      return;
    }

    let message: Record<string, unknown>;
    try { message = JSON.parse(event.data) as Record<string, unknown>; } catch { return; }
    if (message.type === "file-offer") {
      if (incomingRef.current || transferRef.current?.state === "sending") {
        channel?.send(JSON.stringify({ type: "decision", id: message.id, accepted: false, reason: "This device is handling another transfer." }));
        return;
      }
      const offered = Array.isArray(message.files) ? message.files : [];
      const acceptedFiles = offered.filter((file): file is { name: string; size: number; type: string } => {
        if (!file || typeof file !== "object") return false;
        const item = file as Record<string, unknown>;
        return typeof item.name === "string" && item.name.length <= 255 && typeof item.size === "number" && item.size >= 0 && item.size <= 1024 * 1024 * 1024 && typeof item.type === "string" && item.type.length <= 255;
      }).slice(0, 50);
      const total = acceptedFiles.reduce((sum, file) => sum + file.size, 0);
      if (!acceptedFiles.length || acceptedFiles.length !== offered.length || total > 1024 * 1024 * 1024 || typeof message.id !== "string") {
        channel?.send(JSON.stringify({ type: "decision", id: message.id, accepted: false, reason: "Invalid file offer." }));
        return;
      }
      incomingRef.current = message.id;
      setIncoming({ id: message.id, files: acceptedFiles, total });
      return;
    }
    if (message.type === "decision" && typeof message.id === "string" && message.id === transferRef.current?.id) {
      if (message.accepted === true) void sendSelectedRef.current(message.id);
      else { sendingRef.current = false; setTransfer(null); setError(typeof message.reason === "string" ? message.reason : "The other device declined this transfer."); }
      return;
    }
    if (message.type === "file-start" && typeof message.id === "string" && typeof message.name === "string" && typeof message.size === "number" && typeof message.typeHint === "string") {
      const manifest = approvedManifestRef.current;
      const expected = manifest?.files[manifest.nextIndex];
      if (!manifest || manifest.id !== message.id || !expected || expected.name !== message.name || expected.size !== message.size || expected.type !== message.typeHint) {
        setError("The received file did not match the approved offer. Transfer stopped.");
        assemblyRef.current = null;
        return;
      }
      assemblyRef.current = { name: message.name, type: message.typeHint, size: message.size, chunks: [], received: 0 };
      return;
    }
    if (message.type === "file-end") {
      const current = assemblyRef.current;
      if (!current) return;
      if (current.received !== current.size) { setError(`The received size for ${current.name} did not match. Please retry.`); assemblyRef.current = null; return; }
      const result = { name: current.name, type: current.type, size: current.size, blob: new Blob(current.chunks, { type: current.type }) };
      setReceived((items) => [...items, result]);
      if (approvedManifestRef.current) approvedManifestRef.current.nextIndex += 1;
      assemblyRef.current = null;
      return;
    }
    if (message.type === "transfer-complete" && typeof message.id === "string") {
      const manifest = approvedManifestRef.current;
      if (manifest && manifest.id === message.id && manifest.nextIndex !== manifest.files.length) {
        setError("The transfer ended before all approved files arrived. Please retry.");
        return;
      }
      sendingRef.current = false;
      approvedManifestRef.current = null;
      channel?.send(JSON.stringify({ type: "transfer-received", id: message.id }));
      if (manifest) recordHistory({ id: manifest.id, direction: "received", files: manifest.files.map((file) => file.name), total: manifest.files.reduce((sum, file) => sum + file.size, 0), at: Date.now() });
      setTransfer((value) => value && value.id === message.id ? { ...value, state: "complete", done: value.total } : value);
      return;
    }
    if (message.type === "transfer-cancelled") {
      assemblyRef.current = null;
      approvedManifestRef.current = null;
      incomingRef.current = null;
      cancelledRef.current = true;
      sendingRef.current = false;
      setIncoming(null);
      setTransfer((value) => value ? { ...value, state: "cancelled" } : value);
      return;
    }
    if (message.type === "transfer-received") {
      if (typeof message.id === "string") {
        const sent = outgoingHistoryRef.current.get(message.id);
        if (sent) recordHistory({ id: message.id, direction: "sent", ...sent, at: Date.now() });
        outgoingHistoryRef.current.delete(message.id);
      }
      setTransfer((value) => value ? { ...value, state: "complete", done: value.total } : value);
    }
  }, [recordHistory]);

  const setupPeer = useCallback((host: boolean) => {
    if (peerRef.current) return peerRef.current;
    const peer = new RTCPeerConnection({ iceServers: iceServersRef.current });
    peerRef.current = peer;
    peer.onicecandidate = (event) => { if (event.candidate) void postSignal("ice", event.candidate.toJSON()).catch((cause) => setError(cause instanceof Error ? cause.message : "Connection signal failed.")); };
    peer.onconnectionstatechange = () => {
      if (peer.connectionState === "failed" || peer.connectionState === "disconnected") {
        setConnection("failed"); setConnectionText("Connection interrupted. Create a new invite to retry.");
      }
    };
    const installChannel = (channel: RTCDataChannel) => {
      channel.binaryType = "arraybuffer";
      channel.bufferedAmountLowThreshold = 512 * 1024;
      channel.onopen = () => { channelReadyRef.current = true; setConnection("connected"); setConnectionText("Secure device connection established"); };
      channel.onclose = () => { channelReadyRef.current = false; };
      channel.onerror = () => setError("The data connection had a problem. Please reconnect and retry.");
      channel.onmessage = (event) => channelMessageRef.current(event);
    };
    if (host) installChannel(peer.createDataChannel("crossdrop-files", { ordered: true }));
    else peer.ondatachannel = (event) => installChannel(event.channel);
    return peer;
  }, [postSignal]);

  const sendSelectedFiles = useCallback(async (transferId: string) => {
    if (sendingRef.current) return;
    sendingRef.current = true;
    cancelledRef.current = false;
    const snapshot = files;
    const total = snapshot.reduce((sum, item) => sum + item.file.size, 0);
    let done = 0;
    try {
      for (const item of snapshot) {
        const file = item.file;
        sendMessage({ type: "file-start", id: transferId, name: file.name, typeHint: file.type || "application/octet-stream", size: file.size });
        for (let offset = 0; offset < file.size; offset += 64 * 1024) {
          if (cancelledRef.current) throw new Error("Transfer cancelled.");
          const channel = channelRef.current;
          if (!channel || channel.readyState !== "open") throw new Error("Connection lost before the transfer finished. Reconnect and retry.");
          while (channel.bufferedAmount > 2 * 1024 * 1024) {
            await new Promise((resolve) => window.setTimeout(resolve, 30));
            if (cancelledRef.current) throw new Error("Transfer cancelled.");
            if (channel.readyState !== "open") throw new Error("Connection lost before the transfer finished. Reconnect and retry.");
          }
          const chunk = await file.slice(offset, offset + 64 * 1024).arrayBuffer();
          channel.send(chunk);
          done += chunk.byteLength;
          setTransfer({ id: transferId, direction: "sending", state: "sending", total, done });
        }
        sendMessage({ type: "file-end" });
      }
      sendMessage({ type: "transfer-complete", id: transferId });
      sendingRef.current = false;
    } catch (cause) {
      sendingRef.current = false;
      if (cancelledRef.current) return;
      setTransfer({ id: transferId, direction: "sending", state: "cancelled", total, done });
      setError(cause instanceof Error ? cause.message : "Transfer failed. Please retry.");
    }
  }, [files, sendMessage]);

  useEffect(() => {
    transferRef.current = transfer;
    sendSelectedRef.current = sendSelectedFiles;
    channelMessageRef.current = handleChannelMessage;
  }, [handleChannelMessage, sendSelectedFiles, transfer]);

  const startPolling = useCallback((id: string, participant: string, host: boolean) => {
    if (pollingRef.current) return;
    pollingRef.current = true;
    cursorRef.current = 0;
    const poll = async () => {
      if (!pollingRef.current) return;
      try {
        const response = await fetch(`/api/sessions/${id}?participant=${encodeURIComponent(participant)}&after=${cursorRef.current}`, { cache: "no-store" });
        const body = await response.json();
        if (!response.ok) throw new Error(response.status === 410 ? "This invite expired. Create a new one." : body.error ?? "Signaling connection failed.");
        for (const signal of body.events as { id: number; kind: SignalKind; payload: unknown }[]) {
          cursorRef.current = Math.max(cursorRef.current, signal.id);
          if (signal.kind === "join" && host) {
            setConnection("connecting"); setConnectionText("A device joined. Establishing secure connectionâ€¦");
            const peer = setupPeer(true);
            const offer = await peer.createOffer();
            await peer.setLocalDescription(offer);
            await postSignal("offer", peer.localDescription);
          } else if (signal.kind === "offer" && !host) {
            const peer = setupPeer(false);
            await peer.setRemoteDescription(signal.payload as RTCSessionDescriptionInit);
            for (const candidate of pendingIceRef.current.splice(0)) await peer.addIceCandidate(candidate);
            const answer = await peer.createAnswer();
            await peer.setLocalDescription(answer);
            await postSignal("answer", peer.localDescription);
          } else if (signal.kind === "answer" && host && peerRef.current) {
            await peerRef.current.setRemoteDescription(signal.payload as RTCSessionDescriptionInit);
            for (const candidate of pendingIceRef.current.splice(0)) await peerRef.current.addIceCandidate(candidate);
          } else if (signal.kind === "ice" && peerRef.current) {
            const candidate = signal.payload as RTCIceCandidateInit;
            if (peerRef.current.remoteDescription) await peerRef.current.addIceCandidate(candidate);
            else pendingIceRef.current.push(candidate);
          }
        }
      } catch (cause) {
        pollingRef.current = false;
        setConnection("failed");
        setConnectionText("Could not reach the signaling service.");
        setError(cause instanceof Error ? cause.message : "Connection setup failed.");
        return;
      }
      window.setTimeout(poll, 500);
    };
    void poll();
  }, [postSignal, setupPeer]);

  const connectToInvite = useCallback(async (rawInvite: string) => {
    setError("");
    const input = rawInvite.trim();
    let id = input;
    try { if (input.startsWith("http")) id = new URL(input).searchParams.get("join") ?? ""; } catch { /* handled below */ }
    if (!/^[\da-f]{8}-[\da-f-]{27}$/i.test(id)) { setError("That invite link or code doesnâ€™t look valid."); return; }
    const participant = makeId();
    participantRef.current = participant;
    ownerRef.current = false;
    sessionRef.current = id;
    setSessionId(id); setConnection("connecting"); setConnectionText("Joining the other deviceâ€¦");
    try {
      const turnResponse = await fetch("/api/turn-credentials", { cache: "no-store" });
      const turn = await turnResponse.json().catch(() => null) as { iceServers?: RTCIceServer[] } | null;
      if (turn?.iceServers?.length) iceServersRef.current = [...[{ urls: "stun:stun.l.google.com:19302" }, { urls: "stun:stun1.l.google.com:19302" }], ...turn.iceServers];
      setupPeer(false);
      const response = await fetch(`/api/sessions/${id}/events`, { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ participantId: participant, kind: "join", payload: {} }) });
      const body = await response.json();
      if (!response.ok) throw new Error(response.status === 410 ? "This invite expired. Ask for a new one." : body.error ?? "Could not join this device.");
      setInviteUrl(window.location.href);
      startPolling(id, participant, false);
    } catch (cause) {
      finishPeer(); setConnection("failed"); setConnectionText("Could not join this invite.");
      setError(cause instanceof Error ? cause.message : "Could not join this invite.");
    }
  }, [finishPeer, setupPeer, startPolling]);

  const createInvite = useCallback(async () => {
    setError("");
    const participant = makeId();
    participantRef.current = participant;
    ownerRef.current = true;
    try {
      const turnResponse = await fetch("/api/turn-credentials", { cache: "no-store" });
      const turn = await turnResponse.json().catch(() => null) as { iceServers?: RTCIceServer[] } | null;
      if (turn?.iceServers?.length) iceServersRef.current = [...[{ urls: "stun:stun.l.google.com:19302" }, { urls: "stun:stun1.l.google.com:19302" }], ...turn.iceServers];
      const response = await fetch("/api/sessions", { method: "POST", headers: { "Content-Type": "application/json" }, body: JSON.stringify({ participantId: participant }) });
      const body = await response.json();
      if (!response.ok) throw new Error(body.error ?? "Could not create an invite.");
      const url = new URL(window.location.href);
      url.search = ""; url.searchParams.set("join", body.id);
      const invite = url.toString();
      sessionRef.current = body.id; setSessionId(body.id); setInviteUrl(invite);
      setLocalHostInvite(url.hostname === "localhost" || url.hostname === "127.0.0.1");
      setQrCode(await QRCode.toDataURL(invite, { margin: 1, width: 196, color: { dark: "#173b2d", light: "#ffffff" } }));
      setConnection("waiting"); setConnectionText("Waiting for the other device to joinâ€¦");
      startPolling(body.id, participant, true);
    } catch (cause) {
      setError(cause instanceof Error ? cause.message : "Could not create an invite.");
    }
  }, [startPolling]);

  useEffect(() => {
    const join = new URLSearchParams(window.location.search).get("join");
    if (join) window.setTimeout(() => void connectToInvite(join), 0);
    return () => finishPeer();
  }, [connectToInvite, finishPeer]);

  function addFiles(incomingFiles: FileList | File[]) {
    setFiles((current) => {
      const next = [...current];
      for (const file of Array.from(incomingFiles)) {
        if (!next.some((item) => item.file.name === file.name && item.file.size === file.size && item.file.lastModified === file.lastModified)) next.push({ id: makeId(), file });
      }
      return next;
    });
  }

  async function copyInvite() {
    try { await navigator.clipboard.writeText(inviteUrl); setCopyLabel("Copied"); window.setTimeout(() => setCopyLabel("Copy invite link"), 1800); }
    catch { setCopyLabel("Copy the address above"); }
  }

  function sendFiles() {
    if (!channelReadyRef.current || !files.length) return;
    if (files.length > 50 || files.reduce((sum, item) => sum + item.file.size, 0) > 1024 * 1024 * 1024) { setError("For this version, choose up to 50 files totaling 1 GB."); return; }
    const id = makeId();
    const total = files.reduce((sum, item) => sum + item.file.size, 0);
    try {
      outgoingHistoryRef.current.set(id, { files: files.map(({ file }) => file.name), total });
      setTransfer({ id, direction: "sending", state: "sending", total, done: 0 });
      sendMessage({ type: "file-offer", id, files: files.map(({ file }) => ({ name: file.name, size: file.size, type: file.type || "application/octet-stream" })) });
      setError("");
    } catch (cause) { setTransfer(null); setError(cause instanceof Error ? cause.message : "Could not offer these files."); }
  }

  function decideIncoming(accepted: boolean) {
    if (!incoming) return;
    try {
      if (accepted) approvedManifestRef.current = { id: incoming.id, files: incoming.files, nextIndex: 0 };
      sendMessage({ type: "decision", id: incoming.id, accepted });
      if (accepted) setTransfer({ id: incoming.id, direction: "receiving", state: "sending", total: incoming.total, done: 0 });
      setIncoming(null);
    } catch (cause) { setError(cause instanceof Error ? cause.message : "Could not respond to the offer."); }
  }

  function cancelTransfer() {
    if (!transfer) return;
    try { sendMessage({ type: "transfer-cancelled" }); } catch { /* Connection may already be closed. */ }
    cancelledRef.current = true; sendingRef.current = false; assemblyRef.current = null;
    approvedManifestRef.current = null;
    setTransfer((value) => value ? { ...value, state: "cancelled" } : value);
    setIncoming(null);
  }

  const totalBytes = files.reduce((sum, item) => sum + item.file.size, 0);
  const percentage = transfer?.total ? Math.min(100, Math.round((transfer.done / transfer.total) * 100)) : 0;

  return (
    <div className="app-shell">
      <aside className="sidebar">
        <a href="#main" className="brand" aria-label="CrossDrop home"><span className="brand-mark"><Image src="/crossdrop-mark.svg" alt="" width={31} height={31} /></span><span>CrossDrop<span className="brand-period">.</span></span></a>
        <div className="sidebar-label">WORKSPACE</div>
        <nav className="side-nav" aria-label="Main navigation"><a className="nav-link active" href="#send"><Icon name="send" /><span>Send files</span></a><a className="nav-link" href="#devices"><Icon name="devices" /><span>Pair devices</span></a><a className="nav-link" href="#history"><Icon name="history" /><span>Transfer history</span></a></nav>
        <div className="sidebar-bottom"><div className="privacy-card"><span className="privacy-icon"><Icon name="shield" size={17} /></span><div><strong>Your files stay yours</strong><p>File contents travel directly between connected devices.</p></div></div><div className="profile-row"><span className="avatar">G</span><div className="profile-copy"><strong>Guest session</strong><span>{connection === "connected" ? "Device connected" : "No account needed"}</span></div><span className={`online-dot${connection === "connected" ? " is-online" : ""}`} /></div></div>
      </aside>

      <main className="main-content" id="main">
        <header className="topbar"><div className="mobile-brand"><span className="brand-mark"><Image src="/crossdrop-mark.svg" alt="" width={25} height={25} /></span>CrossDrop<span className="brand-period">.</span></div><div className="breadcrumb"><span>Workspace</span><span className="crumb-slash">/</span><strong>Send files</strong></div><span className="help-link">Private, direct transfers <Icon name="shield" size={15} /></span></header>

        <div className="content-wrap" id="send">
          <div className="intro-row" id="devices"><div><div className="eyebrow"><span className="eyebrow-dot" /> PRIVATE FILE TRANSFER</div><h1>Files, where<br className="mobile-break" /> <span>you need them.</span></h1><p className="intro-copy">Move files between your devices with a direct, encrypted connection.</p></div><div className={`connection-pill state-${connection}`}><span className="status-dot" />{connection === "connected" ? "Device connected" : connection === "waiting" ? "Waiting for device" : connection === "connecting" ? "Connectingâ€¦" : connection === "failed" ? "Connection issue" : "Ready to connect"}</div></div>

          <section className="transfer-card" aria-labelledby="transfer-title">
            <div className="card-heading"><div><span className="step-label">STEP 01 <span>Â·</span> CONNECT DEVICES</span><h2 id="transfer-title">Pair with your other device</h2></div>{sessionId && <button type="button" className="clear-button" onClick={() => { if (ownerRef.current) void fetch(`/api/sessions/${sessionRef.current}?participant=${encodeURIComponent(participantRef.current)}`, { method: "DELETE" }); finishPeer(); setSessionId(""); setInviteUrl(""); setQrCode(""); setConnection("idle"); setConnectionText(""); setTransfer(null); setIncoming(null); setError(""); if (window.location.search) window.history.replaceState(null, "", window.location.pathname); }}>End session</button>}</div>

            {!sessionId && connection !== "connecting" && (
              <div className="pair-actions"><div className="pair-option"><span className="pair-icon"><Icon name="devices" size={20} /></span><div><strong>Start a new connection</strong><span>Show a QR code for your other device to scan.</span></div><button className="primary-button" type="button" onClick={() => void createInvite()}>Create invite <Icon name="arrow" size={16} /></button></div><div className="pair-divider"><span>OR JOIN AN INVITE</span></div><form className="join-form" onSubmit={(event) => { event.preventDefault(); void connectToInvite(joinInput); }}><span className="join-icon"><Icon name="link" size={17} /></span><input value={joinInput} onChange={(event) => setJoinInput(event.target.value)} placeholder="Paste an invite link or code" aria-label="Invite link or code"/><button type="submit" className="secondary-button" disabled={!joinInput.trim()}>Join device</button></form></div>
            )}

            {sessionId && connection !== "connected" && (
              <div className="invite-panel">
                {qrCode && <div className="qr-wrap"><Image src={qrCode} alt="QR code to pair another device" width={164} height={164} unoptimized/><span>Scan with your other device</span></div>}
                <div className="invite-copy"><div className="invite-state"><span className="pulse-dot" />{connectionText || "Waiting for the other device to joinâ€¦"}</div><h3>{qrCode ? "Your invite is ready" : "Joining the other device"}</h3><p>{qrCode ? "Open your phone camera and scan this code, or share the invite link." : "This tab will connect once the invite is confirmed."}</p>{inviteUrl && <div className="invite-link-row"><span>{inviteUrl}</span><button className="secondary-button" type="button" onClick={() => void copyInvite()}><Icon name="copy" size={15}/>{copyLabel}</button></div>}{localHostInvite && <span className="local-address-note">For another device, open CrossDrop using your computer&apos;s local network address instead of localhost, then create a new invite.</span>}<span className="expiry-note">This invite is temporary and expires in 10 minutes.</span></div>
              </div>
            )}

            {connection === "connected" && <div className="connected-banner"><span className="connected-check"><Icon name="check" size={16}/></span><div><strong>Devices connected securely</strong><span>{connectionText}</span></div><span className="connected-label">READY TO SHARE</span></div>}
            {error && <div className="error-banner" role="alert">{error}<button type="button" aria-label="Dismiss error" onClick={() => setError("")}><Icon name="close" size={15}/></button></div>}

            {connection === "connected" && <>
              <div className="card-heading file-heading"><div><span className="step-label">STEP 02 <span>Â·</span> CHOOSE FILES</span><h2>What would you like to send?</h2></div>{files.length > 0 && <button type="button" className="clear-button" onClick={() => setFiles([])}>Clear all</button>}</div>
              <div className={`drop-zone${dragging ? " dragging" : ""}`} onDragOver={(event) => { event.preventDefault(); setDragging(true); }} onDragLeave={() => setDragging(false)} onDrop={(event) => { event.preventDefault(); setDragging(false); addFiles(event.dataTransfer.files); }}>
                <input ref={inputRef} className="visually-hidden" type="file" multiple onChange={(event) => { if (event.target.files) addFiles(event.target.files); event.target.value = ""; }} aria-label="Choose files to send"/><div className="upload-icon"><Icon name="plus" size={21}/></div><div className="drop-copy"><strong>Drop your files here</strong><span>or <button className="browse-button" type="button" onClick={() => inputRef.current?.click()}>browse files</button> from your device</span></div><div className="drop-meta"><span>Up to 50 files</span><span className="meta-divider"/><span>1 GB total per transfer</span></div>
              </div>
              {files.length > 0 && <div className="file-section" aria-live="polite"><div className="file-section-heading"><span>Selected files <span className="file-count">{files.length}</span></span><span>{formatBytes(totalBytes)} total</span></div><ul className="file-list">{files.map(({ id, file }) => { const kind = fileIcon(file); return <li className="file-row" key={id}><span className={`file-icon ${kind}`}><Icon name={kind} size={18}/></span><span className="file-details"><strong title={file.name}>{file.name}</strong><span>{formatBytes(file.size)}{file.type ? ` Â· ${file.type}` : ""}</span></span><button className="remove-file" type="button" aria-label={`Remove ${file.name}`} onClick={() => setFiles((current) => current.filter((item) => item.id !== id))}><Icon name="close" size={17}/></button></li>; })}</ul>
                <button type="button" className="primary-button send-button" disabled={!files.length || transfer?.state === "sending"} onClick={sendFiles}><Icon name="send" size={16}/>{transfer?.state === "sending" ? "Waiting for approvalâ€¦" : "Send files"}<Icon name="arrow" size={16}/></button>
              </div>}
              {transfer && <div className="transfer-status"><div className="transfer-status-top"><span>{transfer.state === "complete" ? "Transfer complete" : transfer.state === "cancelled" ? "Transfer cancelled" : transfer.direction === "sending" ? "Waiting for approval or sendingâ€¦" : "Receiving filesâ€¦"}</span><span>{percentage}%</span></div><div className="progress-track"><div style={{ width: `${percentage}%` }}/></div><div className="transfer-status-bottom"><span>{formatBytes(transfer.done)} of {formatBytes(transfer.total)}</span>{transfer.state === "sending" && <button type="button" onClick={cancelTransfer}>Cancel transfer</button>}</div></div>}
              {received.length > 0 && <div className="received-section"><div className="file-section-heading"><span>Received files</span><span>Choose a file to download</span></div><ul className="file-list">{received.map((file, index) => <li className="file-row" key={`${file.name}-${index}`}><span className="file-icon"><Icon name="file" size={18}/></span><span className="file-details"><strong>{file.name}</strong><span>{formatBytes(file.size)} Â· Received</span></span><button type="button" className="download-button" onClick={() => downloadFile(file)}>Download</button></li>)}</ul></div>}
            </>}

            <div className="card-footer"><div className="privacy-note"><Icon name="shield" size={17}/><span>Peer-to-peer connection <i>Â·</i> Files are not stored on CrossDrop</span></div><span className="step-next">{connection === "connected" ? "READY" : "NEXT UP"}<span>{connection === "connected" ? "Choose files" : "Connect a device"}<Icon name="arrow" size={14}/></span></span></div>
          </section>

          {connection === "idle" && <section className="how-section" aria-labelledby="how-title"><div className="how-heading"><div><span className="step-label">A BETTER WAY TO SHARE</span><h2 id="how-title">Three steps. That&apos;s it.</h2></div><p>No cables, apps, or accounts to set up.</p></div><div className="steps-grid"><article className="step-card"><span className="step-number">01</span><div className="step-art"><span className="mini-window"><i/><i/><i/><b><Icon name="file" size={21}/></b></span></div><h3>Choose your files</h3><p>Pick photos, videos, or documents from your device.</p></article><article className="step-card"><span className="step-number">02</span><div className="step-art art-two"><span className="phone-shape"><i/><b/></span><span className="laptop-shape"><i/><b/></span><span className="art-link">â†—</span></div><h3>Connect your devices</h3><p>Pair securely with a quick scan or a short code.</p></article><article className="step-card"><span className="step-number">03</span><div className="step-art"><span className="file-stack"><i/><i/><b><Icon name="arrow" size={18}/></b></span></div><h3>Approve and send</h3><p>Approve the transfer and watch it arrive in real time.</p></article></div></section>}

          <section className="history-section" id="history" aria-labelledby="history-title"><div className="history-heading"><div><span className="step-label">ON THIS DEVICE</span><h2 id="history-title">Recent transfers</h2></div>{history.length > 0 && <button type="button" className="clear-button" onClick={() => { setHistory([]); try { localStorage.removeItem("crossdrop-transfer-history"); } catch { /* Local history is optional. */ } }}>Clear history</button>}</div>{history.length === 0 ? <p className="history-empty">Completed transfers will appear here. This list stays on this device.</p> : <ul className="history-list">{history.map((item) => <li className="history-row" key={item.id}><span className="history-direction"><Icon name={item.direction === "sent" ? "send" : "arrow"} size={16}/></span><span className="file-details"><strong>{item.files.join(", ")}</strong><span>{item.direction === "sent" ? "Sent" : "Received"} Â· {formatBytes(item.total)} Â· {new Date(item.at).toLocaleString()}</span></span><span className="history-complete">Complete</span></li>)}</ul>}</section>
          <footer className="page-footer"><span>Cross-device sharing, kept simple.</span><span className="footer-lock"><Icon name="shield" size={14}/> Direct, encrypted WebRTC connection</span></footer>
        </div>
      </main>

      {incoming && <div className="modal-backdrop"><section className="approval-modal" role="dialog" aria-modal="true" aria-labelledby="approval-title"><span className="approval-icon"><Icon name="file" size={21}/></span><span className="step-label">INCOMING TRANSFER</span><h2 id="approval-title">Accept these files?</h2><p>The other device wants to send you {incoming.files.length} {incoming.files.length === 1 ? "file" : "files"} ({formatBytes(incoming.total)} total).</p><ul className="approval-files">{incoming.files.map((file, index) => <li key={`${file.name}-${index}`}><span>{file.name}</span><span>{formatBytes(file.size)}</span></li>)}</ul><div className="approval-actions"><button type="button" className="secondary-button" onClick={() => decideIncoming(false)}>Decline</button><button type="button" className="primary-button" onClick={() => decideIncoming(true)}>Accept files <Icon name="arrow" size={15}/></button></div></section></div>}
    </div>
  );
}
