import { Routes } from '@angular/router';
import { Login } from './auth/login';
import { authGuard } from './auth/auth.guard';
import { Share } from './share/share';
import { Shell } from './voice/shell/shell';
import { VoiceSpike } from './spike/voice-spike';
import { View } from './view/view';

export const routes: Routes = [
  { path: 'login', component: Login },
  { path: 'app', component: Shell, canActivate: [authGuard] },
  { path: 'app/:serverId', component: Shell, canActivate: [authGuard] },
  { path: 'share', component: Share },
  { path: 'view/:code', component: View },
  { path: 'view', component: View },
  // Trang đo V0, xoá sau V0.
  { path: 'spike/voice', component: VoiceSpike },
  { path: '', pathMatch: 'full', redirectTo: 'app' },
];
