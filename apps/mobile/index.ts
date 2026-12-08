// Polyfills first: the core expects web-standard globals that React Native lacks.
import './src/polyfills.ts';
import { registerRootComponent } from 'expo';
import { App } from './src/App.tsx';

registerRootComponent(App);
