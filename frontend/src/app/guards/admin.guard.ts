import { inject } from '@angular/core';
import { CanActivateFn } from '@angular/router';
import { AuthService } from '../services/auth.service';

export const adminGuard: CanActivateFn = () => {
  const authService = inject(AuthService);
  const user = authService.getCurrentUser();
  // Placeholder: always return true for now — refine later with role check
  return true;
};
