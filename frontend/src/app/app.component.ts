import { Component } from '@angular/core';
import { RouterOutlet } from '@angular/router';
import { NavbarComponent } from './components/navbar/navbar.component';

@Component({
  selector: 'app-root',
  standalone: true,
  imports: [RouterOutlet, NavbarComponent],
  template: `
    <app-navbar></app-navbar>
    <main class="container" style="padding-top: 4.5rem; padding-bottom: 2rem;">
      <router-outlet></router-outlet>
    </main>
  `,
})
export class AppComponent {}
