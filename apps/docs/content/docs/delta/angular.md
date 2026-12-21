# Angular

`@joinbud/delta-angular` bridges Delta signals and Angular signals, one way each.

## Delta to Angular

[`toAngularSignal`](/docs/api/delta-angular/toAngularSignal) returns a native Angular signal and works with or without zones:

::example delta-angular#to-angular

## Angular to Delta

[`fromAngularSignal`](/docs/api/delta-angular/fromAngularSignal) goes the other way. It updates when Angular runs its effects, not at the instant of the Angular write:

::example delta-angular#from-angular

## Server rendering

Server rendering with `@angular/platform-server` and client hydration both work.
