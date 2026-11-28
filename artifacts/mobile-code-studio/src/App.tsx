import { useEffect, useMemo, useRef, useState, type KeyboardEvent } from 'react';
import { ArrowLeft, Bot, Braces, ChevronRight, Circle, Code2, Download, FileCode2, FolderOpen, KeyRound, Play, Plus, RotateCw, Send, Sparkles, Terminal, Trash2, Undo2, X } from 'lucide-react';

type Mode = 'web' | 'python';
type Project = { id: string; name: string; mode: Mode; files: Record<string, string>; updated: number };
type ChatLine = { role: 'user' | 'agent'; text: string; appliedCode?: string };
const STORAGE_KEY = 'pocket-code-studio-projects-v1';
const GEMINI_KEY_STORAGE = 'pocket-code-gemini-api-key';
const webFiles = {
  'index.html': '<!doctype html>\n<html>\n<head>\n  <meta name="viewport" content="width=device-width, initial-scale=1">\n  <link rel="stylesheet" href="style.css">\n</head>\n<body>\n  <main class="card">\n    <span class="eyebrow">A small experiment</span>\n    <h1>Hello, little web.</h1>\n    <p>Made on the move. Change a line and press run.</p>\n    <button id="hello">Say hello</button>\n  </main>\n  <script src="script.js"></script>\n</body>\n</html>',
  'style.css': 'body {\n  min-height: 100vh;\n  display: grid;\n  place-items: center;\n  margin: 0;\n  background: #f3efe5;\n  color: #283b37;\n  font-family: system-ui, sans-serif;\n}\n.card { max-width: 310px; padding: 30px; }\n.eyebrow { color: #478273; font-size: 11px; text-transform: uppercase; letter-spacing: .12em; }\nh1 { font-size: 34px; line-height: 1; }\nbutton { border: 0; padding: 12px 18px; border-radius: 10px; color: white; background: #397d6e; }',
  'script.js': "document.querySelector('#hello').addEventListener('click', () => {\n  alert('Hello from your pocket studio.');\n});",
};
const agentTemplate = `# A tiny rule-based agent\n# Give it a goal and let it choose a next step.\n\nmemory = []\n\ndef respond(message):\n    memory.append(message)\n    text = message.lower()\n    if \"weather\" in text:\n        return \"I would check the local weather tool for you.\"\n    if \"plan\" in text or \"organize\" in text:\n        return \"First, let's break that into three small steps.\"\n    return \"Tell me a little more about what you want to make.\" \n\nprint(respond(\"Help me plan a tiny project\"))`;
const toolsTemplate = `# A mock tool-calling agent\n# Tools are local examples; no network requests are made.\n\ndef search_notes(query):\n    notes = [\"ideas: pocket garden\", \"todo: sketch a tiny timer\"]\n    return [note for note in notes if query.lower() in note.lower()]\n\ndef agent(message):\n    if \"note\" in message.lower():\n        result = search_notes(\"todo\")\n        print(\"tool call → search_notes('todo')\")\n        return \"I found: \" + \", \".join(result)\n    return \"I can search your local notes if you ask about a note.\"\n\nprint(agent(\"Find a note for me\"))`;
const blankTemplate = '# Your Python experiment\n\n';

function readProjects(): Project[] {
  try {
    const raw = localStorage.getItem(STORAGE_KEY);
    if (raw) return JSON.parse(raw) as Project[];
  } catch { /* use starter projects when storage is unavailable */ }
  const now = Date.now();
  return [
    { id: 'starter-web', name: 'Little web card', mode: 'web', files: { ...webFiles }, updated: now - 900000 },
    { id: 'starter-agent', name: 'Pocket agent lab', mode: 'python', files: { 'agent.py': agentTemplate }, updated: now - 3600000 },
  ];
}

function readApiKey(): string {
  try {
    return localStorage.getItem(GEMINI_KEY_STORAGE) ?? '';
  } catch {
    return '';
  }
}

function extractCodeBlock(text: string): string | null {
  const match = text.match(/```[a-zA-Z0-9_-]*\n([\s\S]*?)```/);
  return match ? match[1].trimEnd() : null;
}

declare global {
  interface Window { loadPyodide?: (config: { indexURL: string }) => Promise<any>; }
}

function App() {
  const [projects, setProjects] = useState<Project[]>(readProjects);
  const [activeId, setActiveId] = useState<string | null>(null);
  const [screen, setScreen] = useState<'projects' | 'code' | 'console'>('projects');
  const [fileName, setFileName] = useState('index.html');
  const [showCreate, setShowCreate] = useState(false);
  const [preview, setPreview] = useState(false);
  const [previewKey, setPreviewKey] = useState(0);
  const [toast, setToast] = useState('');
  const [consoleLines, setConsoleLines] = useState<string[]>([]);
  const [pyLoading, setPyLoading] = useState(false);
  const [pyError, setPyError] = useState('');
  const [pyReady, setPyReady] = useState(false);
  const [pythonView, setPythonView] = useState<'console' | 'agent'>('console');
  const [keyboardOpen, setKeyboardOpen] = useState(false);
  const [apiKey, setApiKey] = useState<string>(readApiKey);
  const [showKeyInput, setShowKeyInput] = useState<boolean>(() => !readApiKey());
  const [agentLoading, setAgentLoading] = useState(false);
  const [chat, setChat] = useState<ChatLine[]>([{ role: 'agent', text: 'Add your Gemini API key above, then ask me to inspect your project files, explain errors, or rewrite code.' }]);
  const [message, setMessage] = useState('');
  const [toolLog, setToolLog] = useState<string[]>(['agent ready · project context linked']);
  const editorRef = useRef<HTMLTextAreaElement>(null);
  const previewFrameRef = useRef<HTMLIFrameElement>(null);
  const undoRef = useRef<string[]>([]);
  const pyodideRef = useRef<any>(null);
  const active = projects.find(project => project.id === activeId) ?? null;
  const files = active?.files ?? {};
  const currentCode = files[fileName] ?? '';
  const isPython = active?.mode === 'python';
  const webPreview = useMemo(() => {
    const sourceHtml = files['index.html'] ?? '<main><h1>New page</h1><p>Add some HTML to begin.</p></main>';
    const css = files['style.css'] ?? '';
    const js = files['script.js'] ?? '';
    const html = sourceHtml
      .replace(/<link\b[^>]*href=["']\.?\/?style\.css["'][^>]*>/gi, '')
      .replace(/<script\b[^>]*src=["']\.?\/?script\.js["'][^>]*>\s*<\/script>/gi, '');
    const withCss = html.includes('</head>') ? html.replace('</head>', `<style>${css.replace(/<\/style/gi, '<\\/style')}</style></head>`) : `<style>${css}</style>${html}`;
    const bridge = `(() => {
      const printable = value => {
        if (typeof value === 'string') return value;
        try { return JSON.stringify(value) ?? String(value); } catch { return String(value); }
      };
      for (const level of ['log', 'info', 'warn', 'error']) {
        const original = console[level].bind(console);
        console[level] = (...args) => {
          original(...args);
          parent.postMessage({ pocketCodeConsole: true, level, text: args.map(printable).join(' ') }, '*');
        };
      }
      addEventListener('error', event => {
        parent.postMessage({ pocketCodeConsole: true, level: 'error', text: event.message || 'Script error' }, '*');
      });
    })();`;
    const script = `<script>${bridge}\n${js.replace(/<\/script/gi, '<\\/script')}</script>`;
    return withCss.includes('</body>')
      ? withCss.replace('</body>', `${script}</body>`)
      : `${withCss}${script}`;
  }, [files]);

  useEffect(() => {
    try { localStorage.setItem(STORAGE_KEY, JSON.stringify(projects)); } catch { setToast('Local storage is full'); }
  }, [projects]);
  useEffect(() => {
    try {
      const trimmed = apiKey.trim();
      if (trimmed) localStorage.setItem(GEMINI_KEY_STORAGE, trimmed);
      else localStorage.removeItem(GEMINI_KEY_STORAGE);
    } catch { /* ignore storage errors */ }
  }, [apiKey]);
  useEffect(() => {
    if (!toast) return;
    const timer = window.setTimeout(() => setToast(''), 2200);
    return () => window.clearTimeout(timer);
  }, [toast]);
  useEffect(() => {
    const viewport = window.visualViewport;
    if (!viewport) return;
    const updateKeyboard = () => {
      const gap = Math.max(0, window.innerHeight - viewport.height - viewport.offsetTop);
      setKeyboardOpen(gap > 100);
      document.documentElement.style.setProperty('--keyboard-height', `${gap}px`);
    };
    updateKeyboard();
    viewport.addEventListener('resize', updateKeyboard);
    viewport.addEventListener('scroll', updateKeyboard);
    window.addEventListener('resize', updateKeyboard);
    return () => {
      viewport.removeEventListener('resize', updateKeyboard);
      viewport.removeEventListener('scroll', updateKeyboard);
      window.removeEventListener('resize', updateKeyboard);
      document.documentElement.style.removeProperty('--keyboard-height');
    };
  }, []);
  useEffect(() => {
    const receiveConsole = (event: MessageEvent) => {
      if (event.source !== previewFrameRef.current?.contentWindow) return;
      const data = event.data as { pocketCodeConsole?: unknown; level?: unknown; text?: unknown } | null;
      if (data?.pocketCodeConsole !== true || typeof data.text !== 'string') return;
      const level = typeof data.level === 'string' ? data.level : 'log';
      setConsoleLines(lines => [...lines, `${level}: ${data.text}`].slice(-100));
    };
    window.addEventListener('message', receiveConsole);
    return () => window.removeEventListener('message', receiveConsole);
  }, []);

  const openProject = (project: Project) => {
    setActiveId(project.id);
    setFileName(project.mode === 'web' ? 'index.html' : Object.keys(project.files)[0] ?? 'agent.py');
    setScreen('code');
    setConsoleLines([]);
  };
  const updateFileContent = (targetFile: string, value: string) => {
    if (!active) return;
    const previous = active.files[targetFile] ?? '';
    undoRef.current = [...undoRef.current.slice(-15), previous];
    const id = active.id;
    setProjects(old => old.map(project => project.id === id ? { ...project, files: { ...project.files, [targetFile]: value }, updated: Date.now() } : project));
  };
  const updateFile = (value: string) => {
    updateFileContent(fileName, value);
  };
  const createProject = (mode: Mode, template: 'basic' | 'tools' | 'blank' = 'basic') => {
    const name = mode === 'web' ? 'Untitled web idea' : template === 'tools' ? 'Mock tool agent' : template === 'blank' ? 'Python scratchpad' : 'Rule-based agent';
    const nextFiles: Record<string, string> = mode === 'web' ? { ...webFiles } : { 'agent.py': template === 'tools' ? toolsTemplate : template === 'blank' ? blankTemplate : agentTemplate };
    const project: Project = { id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`, name, mode, files: nextFiles, updated: Date.now() };
    setProjects(old => [project, ...old]);
    setShowCreate(false);
    openProject(project);
  };
  const deleteProject = (event: React.MouseEvent, project: Project) => {
    event.stopPropagation();
    if (!window.confirm(`Delete “${project.name}” from this device?`)) return;
    setProjects(old => old.filter(item => item.id !== project.id));
    if (activeId === project.id) { setActiveId(null); setScreen('projects'); }
    setToast('Project removed from this device');
  };
  const exportFile = () => {
    if (!active || !currentCode) return;
    const blob = new Blob([currentCode], { type: 'text/plain;charset=utf-8' });
    const url = URL.createObjectURL(blob);
    const link = document.createElement('a');
    link.href = url; link.download = fileName; link.click();
    URL.revokeObjectURL(url);
    setToast(`Exported ${fileName}`);
  };
  const insertText = (value: string) => {
    const input = editorRef.current;
    if (!input) return;
    const start = input.selectionStart;
    const end = input.selectionEnd;
    const next = `${currentCode.slice(0, start)}${value}${currentCode.slice(end)}`;
    updateFile(next);
    requestAnimationFrame(() => { input.focus(); input.setSelectionRange(start + value.length, start + value.length); });
  };
  const onEditorKeyDown = (event: KeyboardEvent<HTMLTextAreaElement>) => {
    if (event.key === 'Tab') { event.preventDefault(); insertText('    '); }
  };
  const undo = () => {
    const previous = undoRef.current.pop();
    if (previous !== undefined && active) {
      setProjects(old => old.map(project => project.id === active.id ? { ...project, files: { ...project.files, [fileName]: previous }, updated: Date.now() } : project));
      setToast('Last edit undone');
    }
  };
  const loadPyodide = async () => {
    if (pyodideRef.current) return pyodideRef.current;
    setPyLoading(true); setPyError('');
    try {
      if (!window.loadPyodide) {
        await new Promise<void>((resolve, reject) => {
          const script = document.createElement('script');
          script.src = 'https://cdn.jsdelivr.net/pyodide/v0.26.4/full/pyodide.js';
          script.onload = () => resolve();
          script.onerror = () => reject(new Error('Could not load Pyodide from the official CDN. Check your connection and retry.'));
          document.head.appendChild(script);
        });
      }
      if (!window.loadPyodide) throw new Error('Pyodide did not initialize. Please retry.');
      pyodideRef.current = await window.loadPyodide({ indexURL: 'https://cdn.jsdelivr.net/pyodide/v0.26.4/full/' });
      setPyReady(true);
      return pyodideRef.current;
    } catch (error) {
      setPyError(error instanceof Error ? error.message : 'Python runtime failed to load.');
      return null;
    } finally { setPyLoading(false); }
  };
  const runPython = async () => {
    setScreen('console');
    setPythonView('console');
    setConsoleLines([]);
    const runtime = await loadPyodide();
    if (!runtime || !active) return;
    const output: string[] = [];
    runtime.setStdout({ batched: (text: string) => output.push(text) });
    runtime.setStderr({ batched: (text: string) => output.push(`Error: ${text}`) });
    try {
      await runtime.runPythonAsync(active.files[fileName] ?? '');
      setConsoleLines(output.length ? output : ['Script finished with no output.']);
    } catch (error) {
      setConsoleLines([...output, `Error: ${error instanceof Error ? error.message : String(error)}`]);
    }
  };
  const run = () => {
    if (!active) { setToast('Open a project first'); return; }
    if (active.mode === 'python') void runPython();
    else { setConsoleLines([]); setPreview(true); setPreviewKey(key => key + 1); }
  };

  const buildProjectContext = () => {
    const fileEntries = Object.entries(files);
    const dumpedFiles = fileEntries.length
      ? fileEntries.map(([name, content]) => `--- ${name} ---\n${content}`).join('\n\n')
      : '(no files in project)';
    const logs = consoleLines.length ? consoleLines.slice(-25).join('\n') : '(no console/error output yet)';
    return [
      `Project name: ${active?.name ?? 'Untitled'}`,
      `Mode: ${active?.mode ?? 'unknown'}`,
      `Active file: ${fileName}`,
      `Console / errors:\n${logs}`,
      `Files:\n${dumpedFiles}`,
    ].join('\n\n');
  };

  const sendMessage = async () => {
    const text = message.trim();
    if (!text || agentLoading) return;
    const trimmedKey = apiKey.trim();
    setMessage('');

    if (!trimmedKey) {
      setShowKeyInput(true);
      setChat(old => [
        ...old,
        { role: 'user', text },
        { role: 'agent', text: 'Paste your Gemini API key above first so I can read your code and answer.' },
      ]);
      return;
    }

    setChat(old => [...old, { role: 'user', text }]);
    setAgentLoading(true);
    setToolLog(old => [`gemini · read ${Object.keys(files).length} file(s)`, ...old].slice(0, 5));

    try {
      const response = await fetch(
        `https://generativelanguage.googleapis.com/v1beta/models/gemini-2.5-flash:generateContent?key=${encodeURIComponent(trimmedKey)}`,
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({
            systemInstruction: {
              parts: [
                {
                  text: 'You are Pocket Agent inside Pocket Code Studio on a mobile phone. Inspect the user project files and console/error output. Explain bugs clearly and concisely, and when giving code to apply, include a clean fenced code block.',
                },
              ],
            },
            contents: [
              {
                role: 'user',
                parts: [{ text: `${buildProjectContext()}\n\nUser question:\n${text}` }],
              },
            ],
          }),
        }
      );

      const data = await response.json();
      if (!response.ok) {
        throw new Error(data?.error?.message || `Gemini request failed (${response.status})`);
      }

      const reply =
        data?.candidates?.[0]?.content?.parts
          ?.map((part: { text?: string }) => part.text ?? '')
          .join('')
          .trim() || 'No response returned.';

      const codeBlock = extractCodeBlock(reply);
      setChat(old => [...old, { role: 'agent', text: reply, appliedCode: codeBlock ?? undefined }]);
      setToolLog(old => [`gemini-2.5-flash · replied`, ...old].slice(0, 5));
    } catch (err) {
      const errMsg = err instanceof Error ? err.message : 'Could not reach Gemini API.';
      setChat(old => [...old, { role: 'agent', text: `Error: ${errMsg}` }]);
      setToolLog(old => [`gemini · error`, ...old].slice(0, 5));
    } finally {
      setAgentLoading(false);
    }
  };

  const applySnippetToFile = (code: string) => {
    if (!active) {
      setToast('Open a project first');
      return;
    }
    updateFileContent(fileName, code);
    setScreen('code');
    setPythonView('console');
    setToast(`Applied code to ${fileName}`);
  };

  const resetChat = () => {
    setChat([{ role: 'agent', text: 'Fresh session. Add your Gemini API key if needed and ask about your code.' }]);
    setToolLog(['memory cleared · project context linked']);
  };
  const makeSrcDoc = () => webPreview;

  return (
    <main className={`studio${keyboardOpen ? ' keyboard-open' : ''}`}>
      <div className="studio-shell">
        <header className="topbar">
          <div className="brand"><div className="brand-mark"><Braces size={18} /></div><div><div className="brand-name">Pocket Code</div><div className="brand-sub">studio · gemini enabled</div></div></div>
          {active && <button className="icon-button" aria-label="Return to projects" data-testid="projects-home" onClick={() => { setScreen('projects'); setActiveId(null); }}><FolderOpen size={19} /></button>}
        </header>

        {screen === 'projects' && (
          <section className="screen" aria-label="Projects">
            <div className="eyebrow">A workspace that fits</div>
            <h1 className="page-title">Good ideas,<br />small screens.</h1>
            <p className="intro">A little place to make web things and teach tiny agents how to think.</p>
            <div className="project-hero"><div className="hero-kicker">Your pocket-sized lab</div><div className="hero-title">Make a thought<br />runnable.</div><p className="hero-copy">Everything stays on this device. No account, no cloud, just you and the next line.</p></div>
            <div className="section-heading"><h2>Your projects</h2><span className="tiny-label">{projects.length} saved here</span></div>
            {projects.length ? <div className="project-list">{projects.map(project => (
              <div key={project.id} role="button" tabIndex={0} className="project-card" data-testid={`project-${project.id}`} onClick={() => openProject(project)} onKeyDown={event => { if (event.key === 'Enter') openProject(project); }}>
                <div className="project-icon">{project.mode === 'web' ? <Code2 size={20} /> : <Bot size={20} />}</div><div className="project-info"><div className="project-name">{project.name}</div><div className="project-meta">{project.mode === 'web' ? 'WEB APP' : 'PYTHON & AI AGENT'} · {Object.keys(project.files).length} file{Object.keys(project.files).length > 1 ? 's' : ''}</div></div><button className="icon-button" aria-label={`Delete ${project.name}`} data-testid={`delete-${project.id}`} onClick={event => deleteProject(event, project)}><Trash2 size={15} /></button><ChevronRight className="project-chevron" size={17} />
              </div>
            ))}</div> : <div className="empty-state">No projects yet. Start with a web page or a tiny agent.</div>}
            <button className="new-project" data-testid="new-project" onClick={() => setShowCreate(value => !value)}><Plus size={17} /> New project</button>
            {showCreate && <div className="create-choice"><div className="choice-title">What are we making?</div><div className="choice-row">
              <button className="choice-btn" data-testid="create-web" onClick={() => createProject('web')}><strong><Code2 size={14} /> Web App</strong><small>HTML, CSS, JavaScript</small></button>
              <button className="choice-btn" data-testid="create-python" onClick={() => createProject('python')}><strong><Bot size={14} /> Python & AI</strong><small>Start with an agent</small></button>
            </div><div className="tiny-label" style={{ marginTop: 13 }}>Python starter templates</div><div className="choice-row" style={{ marginTop: 8 }}>
              <button className="choice-btn" data-testid="template-rules" onClick={() => createProject('python', 'basic')}><strong>Rule-based</strong><small>Simple local logic</small></button>
              <button className="choice-btn" data-testid="template-tools" onClick={() => createProject('python', 'tools')}><strong>Mock tools</strong><small>Tool-call pattern</small></button>
              <button className="choice-btn" data-testid="template-blank" onClick={() => createProject('python', 'blank')}><strong>Blank</strong><small>Start from zero</small></button>
            </div></div>}
            <div className="section-heading"><h2>Made for the moment</h2><span className="tiny-label">on-device</span></div>
            <p className="intro">Your code autosaves to this browser. Export any file when it is ready to leave the pocket.</p>
          </section>
        )}

        {screen !== 'projects' && active && (
          <section className="screen" aria-label="Project workspace">
            <div className="workspace-header"><button className="back-link" data-testid="back-projects" onClick={() => setScreen('projects')}><ArrowLeft size={15} /> Projects</button><span className="mode-pill">{isPython ? 'PYTHON · LOCAL RUNTIME' : 'WEB APP · HTML / CSS / JS'}</span></div>
            <h1 className="workspace-name">{active.name}</h1><p className="intro">Edits save automatically on this device.</p>
            {isPython ? <div className="view-tabs" role="tablist" aria-label="Python workspace views"><button className={`view-tab ${pythonView === 'console' ? 'selected' : ''}`} data-testid="python-console-tab" onClick={() => { setPythonView('console'); setScreen('console'); }}>Console</button><button className={`view-tab ${pythonView === 'agent' ? 'selected' : ''}`} data-testid="agent-simulator-tab" onClick={() => { setPythonView('agent'); setScreen('code'); }}>Agent simulator</button></div> : <div className="file-strip" aria-label="Project files">{Object.keys(files).map(name => <button key={name} className={`file-tab ${fileName === name ? 'selected' : ''}`} data-testid={`file-${name}`} onClick={() => setFileName(name)}>{name}</button>)}</div>}
            {screen === 'code' && (pythonView !== 'agent' || !isPython) && <>
              {isPython && <div className="file-strip"><button className={`file-tab selected`} data-testid="file-agent.py">{fileName}</button></div>}
              <div className="code-panel"><div className="code-toolbar"><span>{fileName}</span><span className="save-state"><Circle size={7} fill="currentColor" /> saved locally</span></div>
                <textarea ref={editorRef} aria-label={`Code editor ${fileName}`} className="code-input" data-testid="code-editor" autoCapitalize="off" autoCorrect="off" spellCheck={false} value={currentCode} onChange={event => updateFile(event.target.value)} onKeyDown={onEditorKeyDown} />
              </div>
              <div className="symbol-dock" aria-label="Code symbols">{['{', '}', '[', ']', '(', ')', '<', '>', '/', '=', ':', ';', '"', "'", '_'].map((symbol, index) => <button key={`${symbol}-${index}`} className="symbol-button" data-testid={`symbol-${index}`} aria-label={`Insert ${symbol}`} onClick={() => insertText(symbol)}>{symbol}</button>)}<button className="symbol-button wide" data-testid="insert-tab" onClick={() => insertText('    ')}>Tab</button><button className="symbol-button wide" data-testid="undo-edit" onClick={undo}><Undo2 size={14} /> Undo</button></div>
              <div className="editor-actions"><button className="action-secondary" data-testid="export-file" onClick={exportFile}><Download size={15} /> Export file</button><button className="action-primary" data-testid="run-code" onClick={run}><Play size={15} fill="currentColor" /> {isPython ? 'Run Python' : 'Run / Preview'}</button></div>
              {isPython && <div className="section-heading"><h2>Agent patterns</h2><span className="tiny-label">gemini + context</span></div>}
              {isPython && <button className="action-secondary" style={{ width: '100%' }} data-testid="open-agent-sim" onClick={() => { setPythonView('agent'); setScreen('code'); }}>Open Agent Simulator <ChevronRight size={15} /></button>}
            </>}
            {screen === 'console' && !isPython && <div className="console-box" data-testid="console-output"><div className="console-heading"><span><Terminal size={15} style={{ verticalAlign: 'middle', marginRight: 6 }} />Web console</span><button className="back-link" data-testid="clear-web-console" onClick={() => setConsoleLines([])}>Clear</button></div>
              {consoleLines.length ? <div className="console-lines">{consoleLines.map((line, index) => <div key={index}>{line}</div>)}</div> : <div className="console-empty">No messages yet. Run the web project, then use console.log() in its JavaScript file.</div>}
              <div className="editor-actions"><button className="action-secondary" data-testid="clear-console" onClick={() => setConsoleLines([])}>Clear output</button><button className="action-primary" data-testid="open-web-preview" onClick={() => { setPreview(true); setPreviewKey(key => key + 1); }}><Play size={15} fill="currentColor" /> Open preview</button></div>
            </div>}
            {screen === 'console' && isPython && <div className="console-box" data-testid="console-output"><div className="console-heading"><span><Terminal size={15} style={{ verticalAlign: 'middle', marginRight: 6 }} />Console</span><span className="tiny-label">{pyLoading ? 'starting runtime' : pyReady ? 'pyodide ready' : 'local session'}</span></div>
              {pyLoading ? <div className="console-empty">Loading Python runtime from the official Pyodide CDN…<br />The first run can take a moment.</div> : pyError ? <div className="console-empty" style={{ color: '#b65348' }}>{pyError}<br /><button className="back-link" style={{ margin: '10px auto 0' }} onClick={() => void runPython()}>Retry Python runtime</button></div> : consoleLines.length ? <div className="console-lines">{consoleLines.map((line, index) => <div key={index}>{line}</div>)}</div> : <div className="console-empty">Nothing here yet. Run your script to see local output.</div>}
              <div className="editor-actions"><button className="action-secondary" data-testid="back-to-code" onClick={() => setScreen('code')}><Code2 size={15} /> Back to code</button><button className="action-primary" data-testid="run-python-console" onClick={() => void runPython()}><Play size={15} fill="currentColor" /> Run script</button></div>
            </div>}
            {isPython && pythonView === 'agent' && screen === 'code' && <div className="sim-card" data-testid="agent-simulator">
              <div className="sim-head" style={{ justifyContent: 'space-between' }}>
                <div style={{ display: 'flex', alignItems: 'center', gap: 10 }}>
                  <div className="sim-avatar"><Sparkles size={18} /></div>
                  <div>
                    <strong>Pocket agent</strong>
                    <small>{apiKey.trim() ? `Gemini connected · reads ${Object.keys(files).length} file(s)` : 'Add Gemini API key to connect'}</small>
                  </div>
                </div>
                <div style={{ display: 'flex', alignItems: 'center', gap: 4 }}>
                  <button className="icon-button" data-testid="toggle-api-key" aria-label="Toggle Gemini API key" onClick={() => setShowKeyInput(v => !v)}><KeyRound size={15} /></button>
                  <button className="icon-button" data-testid="reset-chat" aria-label="Reset chat" onClick={resetChat}><RotateCw size={15} /></button>
                </div>
              </div>
              {showKeyInput && (
                <div style={{ marginTop: 10 }}>
                  <input
                    type="password"
                    className="chat-input"
                    data-testid="gemini-api-key-input"
                    style={{ width: '100%', height: 38, fontSize: 13 }}
                    placeholder="Paste Gemini API key (saved on device)"
                    value={apiKey}
                    onChange={event => setApiKey(event.target.value)}
                  />
                </div>
              )}
              <div className="chat-log" aria-live="polite">
                {chat.map((line, index) => (
                  <div key={index} className={`chat-bubble ${line.role === 'user' ? 'user' : ''}`}>
                    <div>{line.text}</div>
                    {line.role === 'agent' && line.appliedCode && (
                      <button
                        type="button"
                        className="action-primary"
                        style={{ height: 30, marginTop: 8, padding: '0 10px', fontSize: 11 }}
                        onClick={() => applySnippetToFile(line.appliedCode!)}
                      >
                        Apply code to {fileName}
                      </button>
                    )}
                  </div>
                ))}
                {agentLoading && <div className="chat-bubble">Reading {fileName} & console…</div>}
              </div>
              <div className="chat-compose">
                <input
                  className="chat-input"
                  data-testid="agent-message"
                  value={message}
                  onChange={event => setMessage(event.target.value)}
                  onKeyDown={event => { if (event.key === 'Enter') void sendMessage(); }}
                  placeholder="Ask what's broken or to fix code…"
                />
                <button className="send-button" data-testid="send-agent-message" aria-label="Send message" disabled={agentLoading} onClick={() => void sendMessage()}><Send size={16} /></button>
              </div>
              <div className="tool-log"><div className="tool-log-title">Memory & tool log</div>{toolLog.map((item, index) => <div className="tool-entry" key={`${item}-${index}`}><span>{item}</span><span className="tool-tag">context</span></div>)}</div>
            </div>}
          </section>
        )}

        <nav className="bottom-nav" aria-label="Main navigation">
          <button className={`nav-item ${screen === 'projects' ? 'active' : ''}`} data-testid="nav-projects" onClick={() => setScreen('projects')}><FolderOpen size={19} /><span>Projects</span></button>
          <button className={`nav-item ${screen === 'code' ? 'active' : ''}`} data-testid="nav-code" onClick={() => { if (!active) setToast('Choose a project first'); else { setScreen('code'); if (active.mode === 'python') setPythonView('console'); } }}><Code2 size={19} /><span>Code</span></button>
          <button className="nav-item nav-run" data-testid="nav-run" aria-label="Run or preview project" onClick={run}><Play size={18} fill="currentColor" /></button>
          <button className={`nav-item ${screen === 'console' ? 'active' : ''}`} data-testid="nav-console" onClick={() => { if (!active) setToast('Choose a project first'); else { setScreen('console'); if (active.mode === 'python') setPythonView('console'); } }}><Terminal size={19} /><span>Console</span></button>
        </nav>
      </div>
      {preview && active?.mode === 'web' && <div className="modal-backdrop" role="dialog" aria-modal="true" aria-label="Live project preview" data-testid="preview-modal"><div className="preview-bar"><div className="preview-title">{active.name} <span style={{ color: '#91a69d', font: '10px var(--mono)' }}> / preview</span></div><div className="preview-controls"><button className="preview-control" data-testid="reload-preview" aria-label="Reload preview" onClick={() => { setConsoleLines([]); setPreviewKey(key => key + 1); }}><RotateCw size={16} /></button><button className="preview-control" data-testid="close-preview" aria-label="Close preview" onClick={() => setPreview(false)}><X size={18} /></button></div></div><div className="preview-frame-wrap">{webPreview.trim() ? <iframe ref={previewFrameRef} key={previewKey} title="Sandboxed web project preview" className="preview-frame" sandbox="allow-scripts allow-forms" srcDoc={makeSrcDoc()} /> : <div className="preview-placeholder"><div><FileCode2 size={30} /><h2>No page to show yet</h2><p>Add some HTML to index.html, then reload the preview.</p></div></div>}</div></div>}
      {toast && <div className="toastline" role="status">{toast}</div>}
    </main>
  );
}

export default App;
