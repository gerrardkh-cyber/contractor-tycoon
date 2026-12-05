// Entry point.
//
// Order 012: this branch shows the isometric site screen and nothing else.
// The drawn game is still in src/ui and still compiles - it is unplugged here,
// not deleted, and src/core, src/data and src/save are untouched.

import { mount } from './ui/iso-scene';

const root = document.querySelector<HTMLElement>('#app');
if (root) mount(root);
