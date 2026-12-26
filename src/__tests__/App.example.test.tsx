import { act, cleanup, fireEvent, render, screen, waitFor, within } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { App } from '../App';
import * as cloudConfig from '../ai/cloudConfig';
import * as hybridService from '../ai/hybridService';
import { COMMUTE_HOME, FEATURED_REVISION } from '../domain/examples';
import { rehearseCloud } from '../rehearsal';
import { rehearsalPace } from '../rehearsalPace';

vi.mock('../ai/hybridService', async (importOriginal) => {
  const actual = await importOriginal<typeof import('../ai/hybridService')>();
  return {
    ...actual,
    checkLocalRuntimeStatus: vi.fn(),
    // The real functions, watched: a request they made would reach the blocked network below.
    runLocalPrivateEdit: vi.fn(actual.runLocalPrivateEdit),
    runApprovedCloudReview: vi.fn(actual.runApprovedCloudReview),
  };
});
vi.mock('../ai/cloudConfig', async (importOriginal) => ({
  ...await importOriginal<typeof import('../ai/cloudConfig')>(),
  getCloudRuntimeStatus: vi.fn(),
}));

const FREE = 'oversaid.free-reviews.v1';
const cloud = vi.mocked(hybridService.runApprovedCloudReview);
const local = vi.mocked(hybridService.runLocalPrivateEdit);
const fetchMock = vi.fn<typeof fetch>();
const openXhr = vi.spyOn(XMLHttpRequest.prototype, 'open');
const button = (name: string | RegExp) => screen.getByRole('button', { name });
const click = (name: string | RegExp) => act(async () => { fireEvent.click(button(name)); });
/** The line under the editor can have a "Check again" of its own. */
const check = () => act(async () => {
  fireEvent.click(screen.getAllByRole('button', { name: /^Check/ }).find((b) => b.classList.contains('ws-btn'))!);
});
const type = (label: string | RegExp, value: string) => fireEvent.change(screen.getByLabelText(label), { target: { value } });
const preview = () => screen.findByTestId('cloud-boundary-preview');

function onDevice(availability: 'available' | 'unavailable' | 'checking' | 'downloading') {
  vi.mocked(hybridService.checkLocalRuntimeStatus).mockResolvedValue({
    availability, downloadProgress: null, detail: '', browserUserAgent: '', chromeVersion: null,
  });
}
async function openExample() {
  await act(async () => { render(<App />); });
  await click('Open the fictional example');
}
/** Check, preview and rehearse, up to the scripted suggestion. */
async function rehearse() {
  await click(/^Check example/);
  expect(await preview()).toHaveTextContent('Preview the scripted review?');
  expect(screen.queryByRole('button', { name: /^Send/ })).toBeNull();
  await click(/^Rehearse/);
  expect(await screen.findByText('Scripted example review')).toBeInTheDocument();
  expect(await screen.findByTestId('visible-post-preview')).toHaveTextContent(FEATURED_REVISION);
  expect(screen.getByText('Scripted example edit')).toBeInTheDocument();
}
function expectNothingUsed() {
  expect(cloud).not.toHaveBeenCalled();
  expect(local).not.toHaveBeenCalled();
  expect(fetchMock).not.toHaveBeenCalled();
  expect(openXhr).not.toHaveBeenCalled();
}

beforeEach(() => {
  localStorage.clear();
  sessionStorage.clear();
  window.history.replaceState(null, '', '/');
  cloud.mockClear();
  local.mockClear();
  openXhr.mockClear();
  onDevice('unavailable');
  vi.mocked(cloudConfig.getCloudRuntimeStatus).mockReturnValue({
    configured: true, billingTier: 'free', detail: '',
  });
  fetchMock.mockReset().mockRejectedValue(new Error('No network in this test.'));
  vi.stubGlobal('fetch', fetchMock);
});
afterEach(() => { cleanup(); vi.unstubAllGlobals(); rehearsalPace.scale = 0; });

describe('The untouched example', () => {
  it.each(['available', 'unavailable', 'checking', 'downloading'] as const)(
    'is scripted and makes no network request with Gemini set up and the on-device model %s', async (availability) => {
      onDevice(availability);
      await openExample();
      expect(screen.getByText('Rehearsal · scripted local edit and review')).toBeInTheDocument();
      await rehearse();
      expect(localStorage.getItem(FREE)).toBeNull();
      expectNothingUsed();
    });

  it('is scripted with a personal API key', async () => {
    fetchMock.mockImplementation(async () => new Response(JSON.stringify({ data: [{ id: 'gpt-6.2-sol' }] })));
    await openExample();
    await click(/^Account menu/);
    await act(async () => { fireEvent.click(screen.getByRole('menuitem', { name: 'Settings' })); });
    await click(/^OpenAI/);
    type('OpenAI API key', 'sk-test-abcdef1234');
    await click('Save key');
    await waitFor(() => expect(screen.getByLabelText('Model')).toBeInTheDocument());
    await act(async () => { fireEvent.click(within(screen.getByRole('dialog', { name: 'Settings' })).getByRole('button', { name: 'Close' })); });
    fetchMock.mockClear();
    await rehearse();
    expectNothingUsed();
  });

  it('runs without the limit popup when both free reviews are used', async () => {
    localStorage.setItem(FREE, '2');
    await openExample();
    await rehearse();
    expect(screen.queryByRole('dialog', { name: /used your 2 free reviews/ })).toBeNull();
    expect(localStorage.getItem(FREE)).toBe('2');
    expectNothingUsed();
  });

  it('stays scripted when the scripted edit is checked again', async () => {
    onDevice('available');
    await openExample();
    await rehearse();
    await click('Check again');
    expect(await preview()).toHaveTextContent('Preview the scripted review?');
    await click(/^Rehearse/);
    expect(await screen.findByText(/Elevated → Low/)).toBeInTheDocument();
    expect(screen.getByText('Scripted example review')).toBeInTheDocument();
    expectNothingUsed();
  });

  it('says the edit is scripted after a post is left out in the preview', async () => {
    await openExample();
    await click(/^Check example/);
    await preview();
    fireEvent.click(screen.getAllByRole('button', { name: /^Remove .* from this send/ })[0]!);
    rehearsalPace.scale = 0.1;
    await click(/^Rehearse/);
    expect(await screen.findByText('Showing the scripted example review…', { selector: '.ws-prog-t' })).toBeInTheDocument();
    await waitFor(() => expect(document.querySelector('.ws-prog-t')).not.toHaveTextContent('Showing the scripted example review…'));
    expect(document.querySelector('.ws-prog-t')).toHaveTextContent('Showing the scripted local edit…');
    expect(await screen.findByText('Scripted example edit')).toBeInTheDocument();
    expectNothingUsed();
  });

  it('gets a scripted edit when one is asked for after stopping the first', async () => {
    onDevice('available');
    await openExample();
    await click(/^Check example/);
    await preview();
    await click(/^Rehearse/);
    rehearsalPace.scale = 1;
    expect(await screen.findByText('Showing the scripted local edit…', { selector: '.ws-prog-t' })).toBeInTheDocument();
    await click(/^Stop/);
    rehearsalPace.scale = 0;
    fireEvent.click(screen.getAllByRole('button', { name: 'Suggest an edit on this device' })[0]!);
    expect(await screen.findByText('Scripted example edit')).toBeInTheDocument();
    expectNothingUsed();
  });
});

describe('A changed example', () => {
  const real = async () => {
    const panel = await preview();
    expect(panel).toHaveTextContent('Send to Gemini?');
    expect(panel).toHaveTextContent('2 free reviews left.');
    expect(screen.queryByRole('button', { name: /^Rehearse/ })).toBeNull();
    cloud.mockImplementationOnce(async (p) => { p.onDispatch?.(); return new Promise(() => {}); });
    await click(/^Send/);
    expect(cloud).toHaveBeenCalledTimes(1);
    expect(localStorage.getItem(FREE)).toBe('1');
  };

  it('gets a real review after the draft is edited', async () => {
    await openExample();
    type('Draft post text', `${COMMUTE_HOME.candidateText} Thanks.`);
    expect(screen.queryByText(/^Rehearsal/)).toBeNull();
    await check();
    await real();
  });

  it('gets a real review after the private note is changed', async () => {
    await openExample();
    await click('location');
    const note = screen.getByLabelText('Anything the editor should know privately?');
    fireEvent.change(note, { target: { value: 'Keep my job private' } });
    fireEvent.keyDown(note, { key: 'Enter' });
    await click(/^Done/);
    await check();
    await real();
  });

  it('gets a real review after an earlier post is added', async () => {
    await openExample();
    await click('Earlier posts (3)');
    await click('+ Add');
    type('Text of new earlier post', 'A post of my own.');
    await click('Add post');
    await click(/^Done/);
    await check();
    await real();
  });

  it('gets a real review when the scripted edit is reworded', async () => {
    await openExample();
    await rehearse();
    await click(/^Edit replacement wording/);
    type(/^Custom replacement/, 'my stop');
    await click('Save');
    await check();
    await real();
  });

  it('names the on-device model for an edit of a real review once the example is restored', async () => {
    onDevice('available');
    local.mockRejectedValueOnce(new Error('Stopped.')).mockRejectedValueOnce(new Error('Stopped.'))
      .mockImplementationOnce(() => new Promise(() => {}));
    cloud.mockImplementationOnce(async (p) => ({ ...await rehearseCloud(p), requestedModel: 'test', observedModel: 'test' }));
    await openExample();
    await click('location');
    const note = screen.getByLabelText('Anything the editor should know privately?');
    fireEvent.change(note, { target: { value: 'Keep my job private' } });
    fireEvent.keyDown(note, { key: 'Enter' });
    await click(/^Done/);
    await check();
    await click('Preview cloud review');
    await click(/^Send/);
    await waitFor(() => expect(local).toHaveBeenCalledTimes(2));
    await click(/location/);
    await click('Remove concern “Keep my job private”');
    await click(/^Done/);
    await act(async () => { fireEvent.click(screen.getAllByRole('button', { name: 'Suggest an edit on this device' })[0]!); });
    expect(local).toHaveBeenCalledTimes(3);
    expect(document.querySelector('.ws-prog-t')).toHaveTextContent('Gemini Nano is checking your draft and private note…');
  });
});
