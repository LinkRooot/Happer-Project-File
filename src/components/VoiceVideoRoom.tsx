import React, { useCallback, useEffect, useRef, useState } from 'react';
import {
  Camera,
  CameraOff,
  HeadphoneOff,
  Headphones,
  Mic,
  MicOff,
  MonitorUp,
  PhoneOff,
  Radio,
  UserPlus,
  Volume2,
} from 'lucide-react';
import { StyledDisplayName, UserAvatar } from './BrandMark';
import type { UserProfileData, VoiceParticipant } from '../types/mastodon';

interface SignalMessage {
  type: string;
  payload: Record<string, unknown>;
}

interface VoiceVideoRoomProps {
  roomId: string;
  roomTitle: string;
  isStage?: boolean;
  initialWithVideo?: boolean;
  currentUser: UserProfileData;
  users: Record<string, UserProfileData>;
  participants: VoiceParticipant[];
  lastSignal: SignalMessage | null;
  onSendWsEvent: (type: string, payload: Record<string, unknown>) => void;
  onLeave: () => void;
  onToast: (text: string, tone?: 'info' | 'error' | 'success') => void;
}

const ICE_SERVERS: RTCIceServer[] = [
  { urls: import.meta.env.VITE_WEBRTC_STUN_URL || 'stun:stun.l.google.com:19302' },
  { urls: 'stun:stun1.l.google.com:19302' },
];

export const VoiceVideoRoom: React.FC<VoiceVideoRoomProps> = ({
  roomId,
  roomTitle,
  isStage = false,
  initialWithVideo = false,
  currentUser,
  users,
  participants,
  lastSignal,
  onSendWsEvent,
  onLeave,
  onToast,
}) => {
  const [muted, setMuted] = useState(false);
  const [deafened, setDeafened] = useState(false);
  const [cameraOn, setCameraOn] = useState(initialWithVideo);
  const [screenSharing, setScreenSharing] = useState(false);
  const [deviceStatus, setDeviceStatus] = useState<string>('Connecting to WebRTC audio/video devices...');
  const [inviteUid, setInviteUid] = useState('');
  const [remoteStreams, setRemoteStreams] = useState<Record<string, MediaStream>>({});

  const localVideoRef = useRef<HTMLVideoElement | null>(null);
  const localStreamRef = useRef<MediaStream | null>(null);
  const screenStreamRef = useRef<MediaStream | null>(null);
  const peersRef = useRef<Map<string, RTCPeerConnection>>(new Map());
  const audioContextRef = useRef<AudioContext | null>(null);
  const analyserFrameRef = useRef<number | null>(null);

  const roomParticipants = participants.filter((p) => p.roomId === roomId);

  const cleanupPeer = useCallback((peerUid: string) => {
    const pc = peersRef.current.get(peerUid);
    if (pc) {
      pc.close();
      peersRef.current.delete(peerUid);
    }
    setRemoteStreams((prev) => {
      const next = { ...prev };
      delete next[peerUid];
      return next;
    });
  }, []);

  const getOrCreatePeerConnection = useCallback(
    (peerUid: string): RTCPeerConnection => {
      const existing = peersRef.current.get(peerUid);
      if (existing) return existing;

      const pc = new RTCPeerConnection({ iceServers: ICE_SERVERS });

      const activeStream = screenStreamRef.current || localStreamRef.current;
      if (activeStream) {
        activeStream.getTracks().forEach((track) => {
          pc.addTrack(track, activeStream);
        });
      }

      pc.onicecandidate = (ev) => {
        if (ev.candidate) {
          onSendWsEvent('webrtc:ice', {
            targetUid: peerUid,
            roomId,
            candidate: ev.candidate.toJSON(),
          });
        }
      };

      pc.ontrack = (ev) => {
        const [stream] = ev.streams;
        if (stream) {
          setRemoteStreams((prev) => ({ ...prev, [peerUid]: stream }));
        }
      };

      pc.onconnectionstatechange = () => {
        if (pc.connectionState === 'failed' || pc.connectionState === 'closed') {
          cleanupPeer(peerUid);
        }
      };

      peersRef.current.set(peerUid, pc);
      return pc;
    },
    [cleanupPeer, onSendWsEvent, roomId]
  );

  // Acquire real local media stream and join WebRTC signaling room
  useEffect(() => {
    let cancelled = false;

    async function initRoom() {
      let acquiredStream: MediaStream | null = null;
      if (navigator.mediaDevices?.getUserMedia) {
        try {
          acquiredStream = await navigator.mediaDevices.getUserMedia({
            audio: true,
            video: initialWithVideo,
          });
          if (!cancelled) {
            setDeviceStatus(
              initialWithVideo
                ? 'Connected via WebRTC (Microphone + Camera active)'
                : 'Connected via WebRTC (Microphone active)'
            );
          }
        } catch {
          // Fallback to audio-only or listen-only when running on a device without camera/microphone
          try {
            acquiredStream = await navigator.mediaDevices.getUserMedia({ audio: true, video: false });
            if (!cancelled) {
              setCameraOn(false);
              setDeviceStatus('Connected via WebRTC (Audio active; no camera detected)');
            }
          } catch {
            if (!cancelled) {
              setCameraOn(false);
              setMuted(true);
              setDeviceStatus(
                'Connected in Listen-Only WebRTC mode (No physical microphone/camera granted on this device)'
              );
            }
          }
        }
      } else {
        setDeviceStatus('Connected to Signaling Room (Browser mediaDevices requires HTTPS or localhost)');
      }

      if (cancelled) {
        acquiredStream?.getTracks().forEach((t) => t.stop());
        return;
      }

      localStreamRef.current = acquiredStream;
      if (localVideoRef.current && acquiredStream) {
        localVideoRef.current.srcObject = acquiredStream;
      }

      // Voice activity level detector via Web Audio API
      if (acquiredStream && acquiredStream.getAudioTracks().length > 0 && typeof AudioContext !== 'undefined') {
        try {
          const ctx = new AudioContext();
          audioContextRef.current = ctx;
          const source = ctx.createMediaStreamSource(acquiredStream);
          const analyser = ctx.createAnalyser();
          analyser.fftSize = 256;
          source.connect(analyser);
          const buffer = new Uint8Array(analyser.frequencyBinCount);
          let lastSpeaking = false;

          const checkLevel = () => {
            analyser.getByteFrequencyData(buffer);
            const avg = buffer.reduce((a, b) => a + b, 0) / buffer.length;
            const nowSpeaking = avg > 18 && !localStreamRef.current?.getAudioTracks()[0]?.muted;
            if (nowSpeaking !== lastSpeaking) {
              lastSpeaking = nowSpeaking;
              onSendWsEvent('voice:state', { roomId, speaking: nowSpeaking });
            }
            analyserFrameRef.current = requestAnimationFrame(checkLevel);
          };
          analyserFrameRef.current = requestAnimationFrame(checkLevel);
        } catch {
          // AudioContext optional
        }
      }

      onSendWsEvent('voice:join', {
        roomId,
        muted: !acquiredStream,
        deafened: false,
        cameraOn: Boolean(acquiredStream?.getVideoTracks().length),
        screenSharing: false,
      });
    }

    void initRoom();

    return () => {
      cancelled = true;
      if (analyserFrameRef.current) cancelAnimationFrame(analyserFrameRef.current);
      void audioContextRef.current?.close().catch(() => {});
      localStreamRef.current?.getTracks().forEach((t) => t.stop());
      screenStreamRef.current?.getTracks().forEach((t) => t.stop());
      for (const pc of peersRef.current.values()) {
        pc.close();
      }
      peersRef.current.clear();
      onSendWsEvent('voice:leave', { roomId });
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [roomId]);

  // Process incoming WebRTC signaling events (new-peer, offer, answer, ice, peer-left)
  useEffect(() => {
    if (!lastSignal) return;
    const { type, payload } = lastSignal;
    if (payload?.roomId && payload.roomId !== roomId) return;

    const handleSignal = async () => {
      if (type === 'webrtc:new-peer') {
        const peerUid = String(payload.peerUid || '');
        if (!peerUid || peerUid === currentUser.uid) return;
        const pc = getOrCreatePeerConnection(peerUid);
        const offer = await pc.createOffer();
        await pc.setLocalDescription(offer);
        onSendWsEvent('webrtc:offer', {
          targetUid: peerUid,
          roomId,
          sdp: pc.localDescription,
        });
      } else if (type === 'webrtc:offer') {
        const fromUid = String(payload.fromUid || '');
        if (!fromUid || !payload.sdp) return;
        const pc = getOrCreatePeerConnection(fromUid);
        await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp as RTCSessionDescriptionInit));
        const answer = await pc.createAnswer();
        await pc.setLocalDescription(answer);
        onSendWsEvent('webrtc:answer', {
          targetUid: fromUid,
          roomId,
          sdp: pc.localDescription,
        });
      } else if (type === 'webrtc:answer') {
        const fromUid = String(payload.fromUid || '');
        const pc = peersRef.current.get(fromUid);
        if (pc && payload.sdp) {
          await pc.setRemoteDescription(new RTCSessionDescription(payload.sdp as RTCSessionDescriptionInit));
        }
      } else if (type === 'webrtc:ice') {
        const fromUid = String(payload.fromUid || '');
        const pc = peersRef.current.get(fromUid);
        if (pc && payload.candidate) {
          await pc.addIceCandidate(new RTCIceCandidate(payload.candidate as RTCIceCandidateInit)).catch(() => {});
        }
      } else if (type === 'webrtc:peer-left') {
        const leftUid = String(payload.uid || '');
        if (leftUid) cleanupPeer(leftUid);
      }
    };

    void handleSignal();
  }, [lastSignal, roomId, currentUser.uid, getOrCreatePeerConnection, onSendWsEvent, cleanupPeer]);

  const toggleMute = () => {
    const next = !muted;
    setMuted(next);
    localStreamRef.current?.getAudioTracks().forEach((t) => {
      t.enabled = !next;
    });
    onSendWsEvent('voice:state', { roomId, muted: next });
  };

  const toggleDeafen = () => {
    const next = !deafened;
    setDeafened(next);
    onSendWsEvent('voice:state', { roomId, deafened: next });
  };

  const toggleCamera = async () => {
    if (cameraOn) {
      localStreamRef.current?.getVideoTracks().forEach((t) => t.stop());
      setCameraOn(false);
      onSendWsEvent('voice:state', { roomId, cameraOn: false });
      return;
    }
    if (!navigator.mediaDevices?.getUserMedia) {
      onToast('Camera capture is unavailable in this environment.', 'error');
      return;
    }
    try {
      const camStream = await navigator.mediaDevices.getUserMedia({ video: true });
      const videoTrack = camStream.getVideoTracks()[0];
      if (localStreamRef.current) {
        localStreamRef.current.addTrack(videoTrack);
      } else {
        localStreamRef.current = camStream;
      }
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = localStreamRef.current;
      }
      for (const pc of peersRef.current.values()) {
        const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
        if (sender) {
          await sender.replaceTrack(videoTrack);
        } else {
          pc.addTrack(videoTrack, localStreamRef.current);
        }
      }
      setCameraOn(true);
      onSendWsEvent('voice:state', { roomId, cameraOn: true });
    } catch {
      onToast('Could not access camera device.', 'error');
    }
  };

  const toggleScreenShare = async () => {
    if (screenSharing) {
      screenStreamRef.current?.getTracks().forEach((t) => t.stop());
      screenStreamRef.current = null;
      setScreenSharing(false);
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = localStreamRef.current;
      }
      onSendWsEvent('voice:state', { roomId, screenSharing: false });
      return;
    }

    if (!navigator.mediaDevices?.getDisplayMedia) {
      onToast('Screen sharing requires desktop browser getDisplayMedia support.', 'error');
      return;
    }

    try {
      const displayStream = await navigator.mediaDevices.getDisplayMedia({ video: true, audio: true });
      screenStreamRef.current = displayStream;
      const screenTrack = displayStream.getVideoTracks()[0];
      screenTrack.onended = () => {
        setScreenSharing(false);
        onSendWsEvent('voice:state', { roomId, screenSharing: false });
      };
      if (localVideoRef.current) {
        localVideoRef.current.srcObject = displayStream;
      }
      for (const pc of peersRef.current.values()) {
        const sender = pc.getSenders().find((s) => s.track?.kind === 'video');
        if (sender) {
          await sender.replaceTrack(screenTrack);
        } else {
          pc.addTrack(screenTrack, displayStream);
        }
      }
      setScreenSharing(true);
      onSendWsEvent('voice:state', { roomId, screenSharing: true });
    } catch {
      onToast('Screen sharing cancelled or unavailable.', 'info');
    }
  };

  const handleSendInvite = () => {
    if (!inviteUid) return;
    onSendWsEvent('call:invite', {
      targetUid: inviteUid,
      roomId,
      withVideo: cameraOn,
    });
    setInviteUid('');
    onToast('Sent real-time call invitation!', 'success');
  };

  return (
    <div className="flex flex-col h-full min-h-0 bg-[#0F0F13] text-white justify-between overflow-hidden">
      {/* Header */}
      <div className="px-3.5 sm:px-6 py-3 sm:py-4 border-b border-white/[0.08] flex flex-col sm:flex-row sm:items-center justify-between gap-2.5 shrink-0 bg-[#141419]/90 backdrop-blur-md">
        <div className="flex items-center gap-2.5 min-w-0">
          <div className="w-9 h-9 rounded-xl bg-[#FCCD31]/15 text-[#FCCD31] flex items-center justify-center shrink-0">
            {isStage ? <Radio className="w-4 h-4" /> : <Volume2 className="w-4 h-4" />}
          </div>
          <div className="min-w-0">
            <h2 className="text-sm sm:text-base font-bold text-white truncate">{roomTitle}</h2>
            <p className="text-[11px] sm:text-xs text-neutral-400 truncate">
              {deviceStatus} · {roomParticipants.length || 1} connected
            </p>
          </div>
        </div>

        {/* Invite User to Call */}
        <div className="flex items-center gap-2 w-full sm:w-auto">
          <select
            value={inviteUid}
            onChange={(e) => setInviteUid(e.target.value)}
            aria-label="Invite member to voice or video room"
            className="flex-1 sm:flex-initial sm:w-48 h-10 px-3 rounded-xl bg-white/[0.08] border border-white/[0.12] text-xs text-white focus:outline-none focus:border-[#FCCD31]"
          >
            <option value="" className="text-neutral-900">
              Invite to call...
            </option>
            {Object.values(users)
              .filter((u) => u.uid !== currentUser.uid)
              .map((u) => (
                <option key={u.uid} value={u.uid} className="text-neutral-900">
                  {u.displayName} (@{u.username})
                </option>
              ))}
          </select>
          <button
            type="button"
            onClick={handleSendInvite}
            disabled={!inviteUid}
            className="h-10 px-3.5 rounded-xl bg-[#FCCD31] hover:bg-[#EBB915] text-[#141413] text-xs font-bold inline-flex items-center gap-1.5 disabled:opacity-40 shrink-0 cursor-pointer transition-colors"
          >
            <UserPlus className="w-3.5 h-3.5" />
            <span>Ring</span>
          </button>
        </div>
      </div>

      {/* Participant Grid */}
      <div className="flex-1 min-h-0 overflow-y-auto px-3.5 sm:px-6 py-4">
        <div className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-3 sm:gap-4 max-w-6xl mx-auto">
          {/* Local Participant Tile */}
          <div
            className={`relative rounded-2xl sm:rounded-3xl bg-[#191920] border p-4 sm:p-5 flex flex-col items-center justify-center aspect-[16/10] sm:aspect-auto min-h-[180px] sm:min-h-[220px] overflow-hidden transition-all ${
              roomParticipants.find((p) => p.uid === currentUser.uid)?.speaking
                ? 'border-[#FCCD31] ring-2 ring-[#FCCD31]/45'
                : 'border-white/[0.08]'
            }`}
          >
            <video
              ref={localVideoRef}
              autoPlay
              playsInline
              muted
              className={`absolute inset-0 w-full h-full object-cover ${
                cameraOn || screenSharing ? 'opacity-100' : 'opacity-0 pointer-events-none'
              }`}
            />
            {!cameraOn && !screenSharing && <UserAvatar user={currentUser} size="xl" showStatus={false} />}

            <div className="absolute bottom-2.5 left-2.5 right-2.5 flex items-center justify-between gap-2 px-3 py-1.5 rounded-xl bg-black/65 backdrop-blur-md text-xs">
              <div className="truncate">
                <StyledDisplayName
                  name={`${currentUser.displayName} (You)`}
                  font={currentUser.displayFont}
                  effect={currentUser.nameEffect}
                  nameColor={currentUser.nameColor}
                />
              </div>
              <div className="flex items-center gap-1.5 text-neutral-300 shrink-0">
                {screenSharing && <span className="text-[#FCCD31] font-semibold">Screen</span>}
                {muted ? <MicOff className="w-3.5 h-3.5 text-rose-400" /> : <Mic className="w-3.5 h-3.5 text-emerald-400" />}
              </div>
            </div>
          </div>

          {/* Remote Participants */}
          {roomParticipants
            .filter((p) => p.uid !== currentUser.uid)
            .map((part) => {
              const peerUser = users[part.uid];
              const remoteStream = remoteStreams[part.uid];
              return (
                <RemotePeerTile
                  key={part.uid}
                  participant={part}
                  user={peerUser}
                  stream={remoteStream}
                  deafened={deafened}
                />
              );
            })}
        </div>
      </div>

      {/* Bottom Controls Dock (mobile-safe >=44px targets) */}
      <div className="px-3 sm:px-6 pt-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] border-t border-white/[0.08] bg-[#141419]/95 backdrop-blur-md shrink-0">
        <div className="flex items-center justify-center gap-2 sm:gap-2.5 flex-wrap max-w-2xl mx-auto">
          <button
            type="button"
            onClick={toggleMute}
            aria-label={muted ? 'Unmute microphone' : 'Mute microphone'}
            className={`min-h-[44px] min-w-[44px] px-3.5 sm:px-4 rounded-2xl text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer ${
              muted ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40' : 'bg-white/[0.09] hover:bg-white/[0.15] text-white'
            }`}
          >
            {muted ? <MicOff className="w-[18px] h-[18px]" /> : <Mic className="w-[18px] h-[18px]" />}
            <span className="hidden sm:inline">{muted ? 'Unmute' : 'Mute'}</span>
          </button>

          <button
            type="button"
            onClick={toggleDeafen}
            aria-label={deafened ? 'Undeafen speaker' : 'Deafen speaker'}
            className={`min-h-[44px] min-w-[44px] px-3.5 sm:px-4 rounded-2xl text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer ${
              deafened
                ? 'bg-rose-500/20 text-rose-300 border border-rose-500/40'
                : 'bg-white/[0.09] hover:bg-white/[0.15] text-white'
            }`}
          >
            {deafened ? <HeadphoneOff className="w-[18px] h-[18px]" /> : <Headphones className="w-[18px] h-[18px]" />}
            <span className="hidden sm:inline">{deafened ? 'Undeafen' : 'Speaker'}</span>
          </button>

          <button
            type="button"
            onClick={toggleCamera}
            aria-label={cameraOn ? 'Turn off camera' : 'Turn on camera'}
            className={`min-h-[44px] min-w-[44px] px-3.5 sm:px-4 rounded-2xl text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer ${
              cameraOn ? 'bg-[#FCCD31] text-[#141413]' : 'bg-white/[0.09] hover:bg-white/[0.15] text-white'
            }`}
          >
            {cameraOn ? <Camera className="w-[18px] h-[18px]" /> : <CameraOff className="w-[18px] h-[18px]" />}
            <span className="hidden sm:inline">{cameraOn ? 'Camera On' : 'Video'}</span>
          </button>

          <button
            type="button"
            onClick={toggleScreenShare}
            aria-label={screenSharing ? 'Stop screen sharing' : 'Share screen'}
            className={`min-h-[44px] min-w-[44px] px-3.5 sm:px-4 rounded-2xl text-xs font-semibold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer ${
              screenSharing ? 'bg-[#FCCD31] text-[#141413]' : 'bg-white/[0.09] hover:bg-white/[0.15] text-white'
            }`}
          >
            <MonitorUp className="w-[18px] h-[18px]" />
            <span className="hidden sm:inline">{screenSharing ? 'Stop Share' : 'Share'}</span>
          </button>

          <button
            type="button"
            onClick={onLeave}
            aria-label="Disconnect from voice room"
            className="min-h-[44px] px-4 sm:px-5 rounded-2xl bg-rose-600 hover:bg-rose-500 text-white text-xs font-bold inline-flex items-center justify-center gap-2 transition-colors cursor-pointer"
          >
            <PhoneOff className="w-[18px] h-[18px]" />
            <span>Leave</span>
          </button>
        </div>
      </div>
    </div>
  );
};

const RemotePeerTile: React.FC<{
  participant: VoiceParticipant;
  user?: UserProfileData;
  stream?: MediaStream;
  deafened: boolean;
}> = ({ participant, user, stream, deafened }) => {
  const mediaRef = useRef<HTMLVideoElement | null>(null);

  useEffect(() => {
    if (mediaRef.current && stream) {
      mediaRef.current.srcObject = stream;
    }
  }, [stream]);

  return (
    <div
      className={`relative rounded-3xl bg-neutral-900/90 border p-5 flex flex-col items-center justify-center min-h-[210px] overflow-hidden ${
        participant.speaking ? 'border-[#FCCD31] ring-2 ring-[#FCCD31]/40' : 'border-white/10'
      }`}
    >
      <video
        ref={mediaRef}
        autoPlay
        playsInline
        muted={deafened}
        className={`absolute inset-0 w-full h-full object-cover ${
          stream && (participant.cameraOn || participant.screenSharing) ? 'opacity-100' : 'opacity-0 pointer-events-none'
        }`}
      />
      {(!stream || (!participant.cameraOn && !participant.screenSharing)) && (
        <UserAvatar user={user} size="xl" showStatus={false} />
      )}
      <div className="absolute bottom-3 left-3 right-3 flex items-center justify-between px-3 py-1.5 rounded-xl bg-black/60 backdrop-blur-md text-xs">
        <StyledDisplayName
          name={user?.displayName || 'Participant'}
          font={user?.displayFont}
          effect={user?.nameEffect}
          nameColor={user?.nameColor}
        />
        {participant.muted ? (
          <MicOff className="w-3.5 h-3.5 text-rose-400" />
        ) : (
          <Mic className="w-3.5 h-3.5 text-emerald-400" />
        )}
      </div>
    </div>
  );
};
