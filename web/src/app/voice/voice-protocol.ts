/**
 * Tin voice trên /ws (docs/VOICE.md §7). Tách riêng khỏi signaling.service để file đó không phình ra;
 * ServerMessage trong signaling.service gộp VoiceServerMessage vào, nên component Room cũ không bị ảnh hưởng.
 * Danh tính luôn lấy từ cookie phiên ở server, không bao giờ nằm trong tin client gửi lên.
 */

export interface VoiceMember {
  username: string;
  muted: boolean;
  deafened: boolean;
  /** false trong thời gian ân hạn (rớt mạng ngắn). */
  connected: boolean;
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

/** Server trả danh sách (và gửi lại mỗi khi thành viên đổi). */
export type VoiceServerMessage = { type: 'voice-servers'; servers: VoiceServerInfo[] };

/** Mã đóng: cookie hết hạn hoặc tài khoản bị xoá → về /login. */
export const CLOSE_SESSION_EXPIRED = 4006;
