import { Routes } from '@angular/router';
import { authGuard } from './auth/auth.guard';

// Mỗi trang là một chunk riêng: trang đăng nhập và người xem khách không tải code voice (và ngược lại).
const login = () => import('./auth/login').then((m) => m.Login);
const shell = () => import('./voice/shell/shell').then((m) => m.Shell);
const share = () => import('./share/share').then((m) => m.Share);
const view = () => import('./view/view').then((m) => m.View);
const download = () => import('./download/download').then((m) => m.Download);
const spike = () => import('./spike/voice-spike').then((m) => m.VoiceSpike);

export const routes: Routes = [
  { path: 'login', loadComponent: login },
  { path: 'download', loadComponent: download, canActivate: [authGuard] },
  { path: 'app', loadComponent: shell, canActivate: [authGuard] },
  { path: 'app/:serverId', loadComponent: shell, canActivate: [authGuard] },
  { path: 'share', loadComponent: share },
  { path: 'view/:code', loadComponent: view },
  { path: 'view', loadComponent: view },
  // Trang đo V0, xoá sau V0.
  { path: 'spike/voice', loadComponent: spike },
  { path: '', pathMatch: 'full', redirectTo: 'app' },
];
