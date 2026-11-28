import { Routes } from '@angular/router';
import { Share } from './share/share';
import { View } from './view/view';

export const routes: Routes = [
  { path: 'share', component: Share },
  { path: 'view/:code', component: View },
  { path: 'view', component: View },
  { path: '', pathMatch: 'full', redirectTo: 'share' },
];
