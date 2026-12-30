// Compares in the background, so that the page never freezes.
import { compare } from './compare.js';

const TIME = 5000; // then the rest is shown as changed

onmessage = ({ data: { a, b, options } }) => {
  const end = performance.now() + TIME;
  postMessage(compare(a, b, options, () => performance.now() > end));
};
