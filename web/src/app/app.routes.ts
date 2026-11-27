import { Routes } from '@angular/router';
import { Share } from './share/share';
import { View } from './view/view';

export const routes: Routes = [
  { path: 'share', component: Share, title: 'Chia sẻ màn hình' },
  { path: 'view/:code', component: View, title: 'Xem màn hình' },
  { path: 'view', component: View, title: 'Xem màn hình' },
  { path: '', pathMatch: 'full', redirectTo: 'share' },
];
