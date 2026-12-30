// Homepage only: starts the moving background. The script itself decides not to
// run on touch screens and for visitors who asked for less motion.
import { startBackground } from './background.js';

const background = startBackground(document.getElementById('background'),
  { mode: 'grid', spacing: 24, reach: 180, strength: 1 });
document.addEventListener('themechange', () => background?.themeChanged()); // sent by theme.js
