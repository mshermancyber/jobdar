import { Component } from '@angular/core';

@Component({
  selector: 'app-mobile',
  standalone: true,
  template: `
    <div class="mobile-view">
      <h1>Jobdar Mobile</h1>
      <p>Mobile experience coming soon.</p>
    </div>
  `,
  styles: [`
    :host {
      display: block;
      min-height: 100vh;
    }
  `]
})
export class MobileComponent {}
