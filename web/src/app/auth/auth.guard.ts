import { inject } from '@angular/core';
import { CanActivateFn, Router } from '@angular/router';
import { AuthService } from './auth.service';

/** Chưa có phiên → /login?next=<trang đang vào>. Chỉ hỏi server khi chưa biết (user() === undefined). */
export const authGuard: CanActivateFn = async (_route, state) => {
  const auth = inject(AuthService);
  const router = inject(Router);
  const user = auth.user() === undefined ? await auth.me() : auth.user();
  return user ? true : router.createUrlTree(['/login'], { queryParams: { next: state.url } });
};
