import { afterEach, describe, expect, it, vi } from 'vitest';
import type { MLCEngineInterface } from '@mlc-ai/web-llm';
import {
  __setWebGpuEngineForTest,
  checkWebGpuAvailable,
  formatWebGpuModelName,
  generateWebGpuTurn,
  getConfiguredWebGpuModelId,
  isWebGpuEngineReady,
  recommendWebGpuModelId,
  WebGpuDeviceError,
} from '../webgpuLocal';

describe('Cross-browser WebGPU local engine fallback', () => {
  afterEach(() => {
    __setWebGpuEngineForTest(null);
    vi.unstubAllEnvs();
  });

  it('reports WebGPU unavailable cleanly when navigator.gpu is absent', async () => {
    expect(isWebGpuEngineReady()).toBe(false);
    expect(await checkWebGpuAvailable()).toBe(false);
    expect(formatWebGpuModelName('Qwen3.5-9B-q4f16_1-MLC')).toBe('Qwen 3.5 9B (WebGPU)');
    expect(formatWebGpuModelName('gemma-4-E2B-it-q4f32_1-MLC')).toBe('Gemma 4 E2B (WebGPU)');
  });

  it('accepts curated defaults and replaces a retired model override', () => {
    vi.stubEnv('VITE_WEBGPU_LOCAL_MODEL', 'gemma-4-E2B-it-q4f16_1-MLC');
    expect(getConfiguredWebGpuModelId()).toBe('gemma-4-E2B-it-q4f32_1-MLC');
    vi.stubEnv('VITE_WEBGPU_LOCAL_MODEL', 'Qwen2.5-1.5B-Instruct-q4f16_1-MLC');
    expect(getConfiguredWebGpuModelId()).toBe('Qwen3.5-9B-q4f16_1-MLC');
  });

  it('passes JSON schema response_format locally, strips thinking tags, and honors AbortSignal', async () => {
    const create = vi.fn().mockResolvedValue({
      choices: [{ message: { content: '<think>internal</think>{"topics":["employer"],"privateValues":[]}' } }],
    });
    const interruptGenerate = vi.fn();
    __setWebGpuEngineForTest({
      chat: { completions: { create } },
      interruptGenerate,
    } as unknown as MLCEngineInterface, 'Qwen3.5-9B-q4f16_1-MLC');

    expect(isWebGpuEngineReady()).toBe(true);
    const schema = { type: 'object', properties: { topics: { type: 'array' } } };
    const text = await generateWebGpuTurn({
      systemInstruction: 'System prompt',
      userPrompt: '{"privacyConcern":"keep employer private"}',
      responseConstraint: schema,
    });
    expect(text).toBe('{"topics":["employer"],"privateValues":[]}');
    expect(create).toHaveBeenCalledWith(
      expect.objectContaining({
        temperature: 0,
        extra_body: { enable_thinking: false },
        response_format: {
          type: 'json_object',
          schema: JSON.stringify(schema),
        },
      }),
    );

    const controller = new AbortController();
    controller.abort(new DOMException('Cancelled', 'AbortError'));
    await expect(
      generateWebGpuTurn({
        systemInstruction: 'System',
        userPrompt: 'User',
        responseConstraint: schema,
        signal: controller.signal,
      }),
    ).rejects.toThrow();
  });

  it('auto-unloads and reports WebGpuDeviceError on GPU OOM/device-lost and enforces per-turn timeouts', async () => {
    const unload = vi.fn().mockResolvedValue(undefined);
    const interruptGenerate = vi.fn();
    __setWebGpuEngineForTest({
      chat: {
        completions: {
          create: vi.fn().mockRejectedValue(new Error('WebGPU device lost: out of memory')),
        },
      },
      interruptGenerate,
      unload,
    } as unknown as MLCEngineInterface, 'Qwen3.5-9B-q4f16_1-MLC');

    await expect(
      generateWebGpuTurn({
        systemInstruction: 'System',
        userPrompt: 'User',
        responseConstraint: { type: 'object' },
      }),
    ).rejects.toThrow(WebGpuDeviceError);
    expect(unload).toHaveBeenCalledOnce();
    expect(isWebGpuEngineReady()).toBe(false);

    // Timeout interrupts hung generation cleanly
    const hungInterrupt = vi.fn();
    __setWebGpuEngineForTest({
      chat: {
        completions: {
          create: vi.fn(() => new Promise(() => {})),
        },
      },
      interruptGenerate: hungInterrupt,
      unload: vi.fn(() => new Promise(() => {})),
    } as unknown as MLCEngineInterface, 'Qwen3.5-4B-q4f16_1-MLC');

    await expect(
      generateWebGpuTurn({
        systemInstruction: 'System',
        userPrompt: 'User',
        responseConstraint: { type: 'object' },
        timeoutMs: 25,
      }),
    ).rejects.toThrow(WebGpuDeviceError);
    expect(hungInterrupt).toHaveBeenCalled();
    expect(isWebGpuEngineReady()).toBe(false);

    // Low maxBufferSize adapter recommends 4B model automatically
    const originalGpu = (navigator as unknown as { gpu?: unknown }).gpu;
    Object.defineProperty(navigator, 'gpu', {
      configurable: true,
      value: {
        requestAdapter: vi.fn().mockResolvedValue({ limits: { maxBufferSize: 512 * 1024 * 1024 } }),
      },
    });
    try {
      expect(await recommendWebGpuModelId()).toBe('Qwen3.5-4B-q4f16_1-MLC');
    } finally {
      Object.defineProperty(navigator, 'gpu', { configurable: true, value: originalGpu });
    }
  });
});
