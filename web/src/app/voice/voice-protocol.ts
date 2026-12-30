/**
 * Tin voice trên /ws (docs/VOICE.md §7). Tách riêng khỏi signaling.service để file đó không phình ra;
 * ServerMessage trong signaling.service gộp VoiceServerMessage vào, nên component Room cũ không bị ảnh hưởng.
 * Danh tính luôn lấy từ cookie phiên ở server, không bao giờ nằm trong tin client gửi lên.
 */

import type { ViewRequest } from './stream/view-limits';

export interface VoiceMember {
  username: string;
  muted: boolean;
  deafened: boolean;
  /** false trong thời gian ân hạn (rớt mạng ngắn). */
  connected: boolean;
  /** V5: tên hiển thị (null = dùng username). Chỉ để HIỂN THỊ: danh tính/khoá luôn là username (VD18). */
  displayName?: string | null;
  /** V4: đang Go Live. Server luôn gửi; để optional cho phần code dựng VoiceMember cục bộ. */
  live?: boolean;
  /** V4: số người đang xem stream của người này. */
  watchers?: number;
}

export interface VoiceChannelInfo {
  id: string;
  name: string;
  members: VoiceMember[];
}

export interface VoiceServerInfo {
  id: string;
  name: string;
  channels: VoiceChannelInfo[];
}


/** Mã đóng: cookie hết hạn hoặc tài khoản bị xoá → về /login. */
export const CLOSE_SESSION_EXPIRED = 4006;

/** Server báo mình đã vào kênh: danh sách thành viên KHÔNG gồm mình → mình là bên gọi (offer) cho từng người. */
export interface VoiceJoinedMessage {
  type: 'voice-joined';
  channel: string;
  members: VoiceMember[];
  iceServers: RTCIceServer[];
}
/** Người mới vào: mình CHỜ offer của họ (server đảm bảo tin này tới trước offer). */
export interface VoiceMemberJoinedMessage extends VoiceMember {
  type: 'voice-member-joined';
  channel: string;
}
export interface VoiceMemberLeftMessage {
  type: 'voice-member-left';
  channel: string;
  username: string;
}
export interface VoiceStateMessage {
  type: 'voice-state';
  username: string;
  muted: boolean;
  deafened: boolean;
}

/** V5: admin đã mời mình ra khỏi kênh. WebSocket vẫn mở, vào lại được; mình KHÔNG gửi voice-leave. */
export interface VoiceKickedMessage {
  type: 'voice-kicked';
  by: string;
}

/** Mã đóng: bạn vừa vào voice từ tab khác (tab này dừng hẳn, không nối lại). */
export const CLOSE_VOICE_REPLACED = 4001;

/** Tên kết nối trong data.pc: voice tách khỏi Go Live (V4) để đổi codec/bắt đầu stream không làm đứt tiếng nói. */
export const VOICE_PC = 'voice';

export type PeerStatus = 'connecting' | 'connected' | 'reconnecting' | 'failed';

/** Mã lỗi voice mà UI dịch được (messages.ts: err.<CODE>). */
export const VOICE_ERROR_CODES = ['CHANNEL_FULL', 'CHANNEL_NOT_FOUND', 'NOT_IN_CHANNEL', 'NO_TARGET', 'NOT_LIVE', 'STREAM_FULL', 'FORBIDDEN', 'BAD_MESSAGE'] as const;

/** Mọi tin voice từ server → client (gộp vào ServerMessage ở signaling.service). */
export type VoiceServerMessage =
  /** Server trả danh sách (và gửi lại mỗi khi thành viên đổi). */
  | { type: 'voice-servers'; servers: VoiceServerInfo[] }
  | VoiceJoinedMessage
  | VoiceMemberJoinedMessage
  | VoiceMemberLeftMessage
  | VoiceStateMessage
  | VoiceKickedMessage
  | VoiceStreamMessage;

// ---------- V4: Go Live ----------

/** Tên kết nối stream trong data.pc: mỗi stream một tên theo người phát, hai chiều dùng CÙNG giá trị. */
export const STREAM_PC_PREFIX = 'stream:';
export function streamPc(streamer: string): string {
  return STREAM_PC_PREFIX + streamer;
}
/** Số người xem tối đa mỗi stream (khớp voice.max-stream-watchers của server, VD17). Chỉ để tắt nút sớm; server mới là bên quyết. */
export const MAX_STREAM_WATCHERS = 3;

/** Tới người PHÁT: có người muốn xem → tạo peer sendonly và OFFER cho họ (chủ track gửi offer, D8). */
export interface VoiceStreamWatcherJoined {
  type: 'voice-stream-watcher-joined';
  username: string;
  /** AD10: chất lượng người xem xin (client cũ không có = gốc). */
  view?: ViewRequest;
}
/** Tới người PHÁT: người xem đổi chất lượng xin (chỉ áp cho riêng người đó). */
export interface VoiceStreamWatcherView {
  type: 'voice-stream-watcher-view';
  username: string;
  view: ViewRequest;
}
export interface VoiceStreamWatcherLeft {
  type: 'voice-stream-watcher-left';
  username: string;
}
/** Tới người XEM: stream đã kết thúc → đóng, về lưới avatar. */
export interface VoiceStreamEnded {
  type: 'voice-stream-ended';
  streamer: string;
}
export type VoiceStreamMessage = VoiceStreamWatcherJoined | VoiceStreamWatcherView | VoiceStreamWatcherLeft | VoiceStreamEnded;
