import { Routes } from '@angular/router';
import { LoginComponent } from './components/login/login.component';
import { RegisterComponent } from './components/register/register.component';
import { DashboardComponent } from './components/dashboard/dashboard.component';
import { ResumeComponent } from './components/resume/resume.component';
import { PreferencesComponent } from './components/preferences/preferences.component';
import { JobDetailComponent } from './components/job-detail/job-detail.component';
import { AppliedComponent } from './components/applied/applied.component';
import { SavedComponent } from './components/saved/saved.component';
import { ProfileComponent } from './components/profile/profile.component';
import { AutomationViewerComponent } from './components/automation/automation-viewer.component';
import { authGuard } from './guards/auth.guard';
import { adminGuard } from './guards/admin.guard';

export const routes: Routes = [
  { path: '', redirectTo: '/dashboard', pathMatch: 'full' },
  { path: 'login', component: LoginComponent },
  { path: 'register', component: RegisterComponent },
  { path: 'dashboard', component: DashboardComponent, canActivate: [authGuard] },
  { path: 'resume', component: ResumeComponent, canActivate: [authGuard] },
  { path: 'preferences', component: PreferencesComponent, canActivate: [authGuard] },
  { path: 'jobs/:id', component: JobDetailComponent, canActivate: [authGuard] },
  { path: 'applied', component: AppliedComponent, canActivate: [authGuard] },
  { path: 'saved', component: SavedComponent, canActivate: [authGuard] },
  { path: 'profile', component: ProfileComponent, canActivate: [authGuard] },
  { path: 'automation', component: AutomationViewerComponent, canActivate: [authGuard] },
  { path: 'admin', component: LoginComponent, canActivate: [authGuard, adminGuard] },
  {
    path: 'mobile',
    loadChildren: () => import('./mobile/mobile.routes').then(m => m.mobileRoutes)
  },
  { path: '**', redirectTo: '/dashboard' },
];
