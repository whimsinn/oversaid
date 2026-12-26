import '@testing-library/jest-dom/vitest';
import { cleanup } from '@testing-library/react';
import { afterEach } from 'vitest';
import { rehearsalPace } from '../rehearsalPace';

rehearsalPace.scale = 0;

afterEach(() => {
  cleanup();
});
