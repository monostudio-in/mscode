// About / Terms & first-use consent gate for Mono AI.

import React from 'react';
import { MONO_AI_TERMS_VERSION } from '../manifest';
import { AiIcon } from './icons';

interface AboutModalProps {
  acceptedVersion: string;
  onAccept: () => void;
  onClose: () => void;
}

export const AboutModal: React.FC<AboutModalProps> = ({ acceptedVersion, onAccept, onClose }) => {
  const needsConsent = acceptedVersion !== MONO_AI_TERMS_VERSION;

  return (
    <div className="mono-ai-overlay" role="dialog" aria-label="About Mono AI and Terms">
      <div className="mono-ai-header">
        <div className="mono-ai-header-title">
          <AiIcon.info size={14} />
          <span>About Mono AI · v{MONO_AI_TERMS_VERSION}</span>
        </div>
        {!needsConsent && (
          <button type="button" className="mono-ai-icon-btn" onClick={onClose} aria-label="Close">
            <AiIcon.x size={14} />
          </button>
        )}
      </div>

      <div className="mono-ai-overlay-body" style={{ fontSize: '11.5px', lineHeight: 1.5 }}>
        <section>
          <div style={{ fontWeight: 600, marginBottom: '2px' }}>What Mono AI is</div>
          <p style={{ margin: 0, color: 'var(--ms-text-faded)' }}>
            An extension-based multi-provider coding agent for Mono Studio. It uses direct fetch-only SSE adapters with no bundled vendor SDKs and activates lazily when opened.
          </p>
        </section>

        <section>
          <div style={{ fontWeight: 600, marginBottom: '2px' }}>Data Flow</div>
          <p style={{ margin: 0, color: 'var(--ms-text-faded)' }}>
            Prompts, files you attach or the agent reads, and tool outputs are sent only to the model provider you select. Web search queries are sent to Tavily (or your configured proxy URL). Telemetry is off by default.
          </p>
        </section>

        <section>
          <div style={{ fontWeight: 600, marginBottom: '2px' }}>API Keys & Storage</div>
          <p style={{ margin: 0, color: 'var(--ms-text-faded)' }}>
            API keys entered in Mono AI are stored locally on this device using lightweight obfuscation (not hardware Keystore encryption yet). You can clear or replace keys anytime in Mono AI Key Settings.
          </p>
        </section>

        <section>
          <div style={{ fontWeight: 600, marginBottom: '2px' }}>Agent Powers & Safety</div>
          <p style={{ margin: 0, color: 'var(--ms-text-faded)' }}>
            Depending on your selected permission mode (default: autoEdit), Mono AI can read/edit workspace files, run terminal commands (with approval), search the web, and adjust settings. Per-turn checkpoints let you undo or restore file edits. You remain responsible for reviewing generated changes and commands.
          </p>
        </section>

        <section>
          <div style={{ fontWeight: 600, marginBottom: '2px' }}>AI Limitations & Third-Party Terms</div>
          <p style={{ margin: 0, color: 'var(--ms-text-faded)' }}>
            AI output may be inaccurate or incomplete. Usage costs are billed directly by your chosen providers. Each provider and Tavily search terms apply. Provided as-is without warranty.
          </p>
        </section>

        <section>
          <div style={{ fontWeight: 600, marginBottom: '2px' }}>Open-Source Notice</div>
          <p style={{ margin: 0, color: 'var(--ms-text-faded)' }}>
            Agent event loop and neutral session concepts are inspired by Pi (MIT design reference only; no Pi package is bundled).
          </p>
        </section>
      </div>

      <div style={{ padding: '8px', borderTop: '1px solid var(--ms-border, rgba(255,255,255,0.08))', display: 'flex', justifyContent: 'flex-end', gap: '6px' }}>
        {!needsConsent ? (
          <button type="button" className="mono-ai-btn primary" onClick={onClose}>Done</button>
        ) : (
          <button type="button" className="mono-ai-btn primary" onClick={onAccept}>
            I Understand & Accept
          </button>
        )}
      </div>
    </div>
  );
};
