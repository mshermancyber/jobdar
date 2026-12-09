import { Routes } from '@angular/router';
import { authGuard } from '../guards/auth.guard';
import { MobileLayoutComponent } from './mobile-layout/mobile-layout.component';
import { MobileFeedComponent } from './mobile-feed/mobile-feed.component';
import { MobileDetailComponent } from './mobile-detail/mobile-detail.component';
import { MobileAppliedComponent } from './mobile-applied/mobile-applied.component';
import { MobileCalendarComponent } from './mobile-calendar/mobile-calendar.component';
import { MobileLoginComponent } from './mobile-login/mobile-login.component';

export const mobileRoutes: Routes = [
  {
    path: '',
    component: MobileLayoutComponent,
    children: [
      { path: '', redirectTo: 'feed', pathMatch: 'full' },
      { path: 'feed', component: MobileFeedComponent, canActivate: [authGuard] },
      { path: 'detail/:id', component: MobileDetailComponent, canActivate: [authGuard] },
      { path: 'applied', component: MobileAppliedComponent, canActivate: [authGuard] },
      { path: 'calendar', component: MobileCalendarComponent, canActivate: [authGuard] },
      { path: 'login', component: MobileLoginComponent },
    ],
  },
];
