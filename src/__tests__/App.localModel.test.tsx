import { act, fireEvent, render, screen, waitFor } from '@testing-library/react';
import { beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import * as cloudConfig from '../ai/cloudConfig';
import * as hybridService from '../ai/hybridService';
import type { LocalRuntimeStatus } from '../domain/types';

vi.mock('../ai/hybridService', async (importOriginal) => ({
  ...await importOriginal<typeof import('../ai/hybridService')>(),
  checkLocalRuntimeStatus: vi.fn(),
  downloadLocalModel: vi.fn(),
  runLocalPrivateEdit: vi.fn(),
  runApprovedCloudReview: vi.fn(),
}));

vi.mock('../ai/cloudConfig', async (importOriginal) => ({
  ...await importOriginal<typeof import('../ai/cloudConfig')>(),
  getCloudRuntimeStatus: vi.fn(),
}));

const QWEN = 'Qwen3.5-4B-q4f16_1-MLC';
const GEMMA = 'gemma-4-E2B-it-q4f32_1-MLC';

function runtime(local: Partial<LocalRuntimeStatus>) {
  vi.mocked(hybridService.checkLocalRuntimeStatus).mockResolvedValue({
    availability: 'downloadable', downloadProgress: 0, detail: '', browserUserAgent: '', chromeVersion: null,
    engine: 'webgpu', shaderF16: true, ...local,
  });
  vi.mocked(cloudConfig.getCloudRuntimeStatus).mockReturnValue({
    configured: true, billingTier: 'free', detail: '',
  });
}

async function open() {
  window.history.replaceState(null, '', '/#/workspace');
  await act(async () => { render(<App />); });
  fireEvent.change(screen.getByLabelText('Draft post text'), { target: { value: 'I lost my keys at the tram stop.' } });
}

const modelMenu = () => screen.findByLabelText<HTMLSelectElement>('Local model');

describe('Loading the on-device model', () => {
  beforeEach(() => {
    vi.clearAllMocks();
    localStorage.clear();
    sessionStorage.clear();
  });

  it('offers only the models this graphics device can run', async () => {
    runtime({ shaderF16: false });
    await open();
    const menu = await modelMenu();
    expect([...menu.options].map(o => o.value)).toEqual([GEMMA]);
    vi.mocked(hybridService.downloadLocalModel).mockRejectedValue(new Error('stop here'));
    await act(async () => { fireEvent.click(await screen.findByRole('button', { name: 'Download local model (~2.8 GB)' })); });
    expect(hybridService.downloadLocalModel).toHaveBeenCalledWith(expect.any(Function), GEMMA);
  });

  it('offers to load a model this browser already holds, without naming a download', async () => {
    runtime({ downloadedModelId: GEMMA });
    await open();
    expect(await screen.findByRole('button', { name: 'Load local model' })).toBeEnabled();
    const menu = await modelMenu();
    expect(menu.value).toBe(GEMMA);
    fireEvent.change(menu, { target: { value: QWEN } });
    expect(screen.getByRole('button', { name: 'Download local model (~2.4 GB)' })).toBeEnabled();
  });

  it('still checks and sends with Gemini while the local model downloads', async () => {
    runtime({});
    await open();
    vi.mocked(hybridService.downloadLocalModel).mockReturnValue(new Promise(() => {}));
    vi.mocked(hybridService.runApprovedCloudReview).mockReturnValue(new Promise(() => {}));
    fireEvent.click(await screen.findByRole('button', { name: /^Download local model/ }));
    const check = await screen.findByRole('button', { name: /^Check/ });
    expect(check).toBeEnabled();
    fireEvent.click(check);
    const send = await screen.findByRole('button', { name: /^Send/ });
    expect(send).toBeEnabled();
    fireEvent.click(send);
    await waitFor(() => expect(hybridService.runApprovedCloudReview).toHaveBeenCalledOnce());
  });
});
