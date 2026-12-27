// Shared online-agent protocol: tool registry, Action AST validation, prompts and schemas.
// Used by the frontend executor and by the server planner endpoint.
// Pure JS with no DOM or Node APIs so both sides can import it.

export const AGENT_PROTOCOL_VERSION = 1;
export const AGENT_MAX_STEPS = 10;
export const AGENT_MAX_CONTENT_CHARS = 60000;
export const AGENT_MAX_FILES = 20;

export const DESTRUCTIVE_MACROS = ['kill_port_3000', 'empty_trash'];
export const ALLOWED_MACROS = [
  'git_status',
  'toggle_dark_mode',
  'toggle_mute',
  'kill_port_3000',
  'empty_trash',
];

export const FORBIDDEN_TOOLS = new Set([
  'shell',
  'exec',
  'execute',
  'run_command',
  'run_shell',
  'terminal',
  'bash',
  'cmd',
  'powershell',
  'eval',
  'write_system',
]);

// Argument definitions:
//   type: string | boolean | number | enum | fileArray | any
//   required: boolean (default false)
//   max: max string length, min/max for number
//   values: allowed enum values
//   refs: true when a {{...}} reference is allowed (default true for string/any)
export const TOOL_SPECS = {
  open_app: {
    risk: 'safe',
    args: { app: { type: 'string', required: true, max: 120 } },
  },
  open_url: {
    risk: 'safe',
    args: { url: { type: 'string', required: true, max: 1200 } },
  },
  open_path: {
    risk: 'safe',
    args: { path: { type: 'string', required: true, max: 600 } },
  },
  find_file: {
    risk: 'safe',
    args: { query: { type: 'string', required: true, max: 200 } },
  },
  read_file: {
    risk: 'sensitive',
    args: { path: { type: 'string', required: true, max: 600 } },
  },
  read_screen: {
    risk: 'sensitive',
    args: {},
  },
  read_clipboard: {
    risk: 'sensitive',
    args: {},
  },
  read_page: {
    risk: 'safe',
    args: { url: { type: 'string', required: false, max: 1200 } },
  },
  write_notepad: {
    risk: 'mutating',
    args: {
      filename: { type: 'string', required: false, max: 120 },
      content: { type: 'string', required: true, max: AGENT_MAX_CONTENT_CHARS, preserve: true },
    },
  },
  write_file: {
    risk: 'mutating',
    args: {
      path: { type: 'string', required: true, max: 300 },
      content: { type: 'string', required: true, max: AGENT_MAX_CONTENT_CHARS, preserve: true },
      overwrite: { type: 'boolean', required: false },
      openInVscode: { type: 'boolean', required: false },
    },
  },
  scaffold_project: {
    risk: 'mutating',
    args: {
      projectName: { type: 'string', required: true, max: 60 },
      files: { type: 'fileArray', required: true },
    },
  },
  open_in_vscode: {
    risk: 'safe',
    args: { path: { type: 'string', required: false, max: 600 } },
  },
  deliverable: {
    risk: 'mutating',
    args: {
      kind: { type: 'enum', values: ['csv', 'slides', 'doc', 'md'], required: true, refs: false },
      filename: { type: 'string', required: true, max: 120 },
      content: { type: 'string', required: true, max: AGENT_MAX_CONTENT_CHARS, preserve: true },
    },
  },
  web_search: {
    risk: 'safe',
    args: {
      query: { type: 'string', required: true, max: 300 },
      limit: { type: 'number', required: false, min: 1, max: 8 },
    },
  },
  pick_best: {
    risk: 'safe',
    args: {
      items: { type: 'any', required: true },
      criterion: { type: 'string', required: true, max: 300 },
    },
  },
  generate: {
    risk: 'safe',
    args: {
      instruction: { type: 'string', required: true, max: 600 },
      input: { type: 'any', required: false },
    },
  },
  run_macro: {
    risk: 'mutating',
    args: {
      macroId: { type: 'enum', values: ALLOWED_MACROS, required: true, refs: false },
    },
  },
};

export const TOOL_NAMES = Object.keys(TOOL_SPECS);

export const REF_STRING_RE = /^\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}$/;
export const EMBEDDED_REF_RE = /\{\{\s*([a-zA-Z0-9_.]+)\s*\}\}/g;

export function isRefString(value) {
  return typeof value === 'string' && REF_STRING_RE.test(value.trim());
}

export function hasEmbeddedRef(value) {
  if (typeof value !== 'string') return false;
  if (!value.includes('{{')) return false;
  EMBEDDED_REF_RE.lastIndex = 0;
  return EMBEDDED_REF_RE.test(value);
}

function validateStringArg(name, value, spec, where, errors) {
  if (typeof value !== 'string') {
    errors.push(`${where}.${name} must be a string`);
    return;
  }
  const trimmed = value.trim();
  if (!trimmed && spec.required) {
    errors.push(`${where}.${name} is required`);
    return;
  }
  if (spec.required && trimmed.length === 0) {
    errors.push(`${where}.${name} cannot be empty`);
    return;
  }
  const refAllowed = spec.refs !== false;
  const ref = refAllowed && isRefString(value);
  if (!ref) {
    if (hasEmbeddedRef(value) && spec.refs === false) {
      errors.push(`${where}.${name} cannot contain a reference`);
      return;
    }
    if (spec.max && value.length > spec.max) {
      errors.push(`${where}.${name} is too long (max ${spec.max} chars)`);
    }
  }
}

function validateFileArray(name, value, where, errors) {
  if (!Array.isArray(value)) {
    errors.push(`${where}.${name} must be an array of {path, content}`);
    return;
  }
  if (value.length === 0) {
    errors.push(`${where}.${name} must contain at least one file`);
    return;
  }
  if (value.length > AGENT_MAX_FILES) {
    errors.push(`${where}.${name} has too many files (max ${AGENT_MAX_FILES})`);
    return;
  }
  value.forEach((entry, index) => {
    const itemWhere = `${where}.${name}[${index}]`;
    if (!entry || typeof entry !== 'object' || Array.isArray(entry)) {
      errors.push(`${itemWhere} must be an object with path and content`);
      return;
    }
    const allowed = new Set(['path', 'content']);
    for (const key of Object.keys(entry)) {
      if (!allowed.has(key)) errors.push(`${itemWhere} has unknown field "${key}"`);
    }
    if (typeof entry.path !== 'string' || !entry.path.trim()) {
      errors.push(`${itemWhere}.path must be a non-empty string`);
    } else if (entry.path.length > 200) {
      errors.push(`${itemWhere}.path is too long`);
    } else if (entry.path.split(/[\\/]+/).some((seg) => seg === '..' || seg === '.')) {
      errors.push(`${itemWhere}.path must not contain traversal segments`);
    } else if (/^[a-zA-Z]:/.test(entry.path) || entry.path.startsWith('/') || entry.path.startsWith('\\')) {
      errors.push(`${itemWhere}.path must be relative`);
    }
    if (typeof entry.content !== 'string') {
      errors.push(`${itemWhere}.content must be a string`);
    } else if (entry.content.length > AGENT_MAX_CONTENT_CHARS) {
      errors.push(`${itemWhere}.content is too long`);
    }
  });
}

function validateStepArgs(step, index, errors) {
  const where = `steps[${index}]`;
  const tool = step.tool;
  if (typeof tool !== 'string' || !tool.trim()) {
    errors.push(`${where}.tool must be a non-empty string`);
    return null;
  }
  if (FORBIDDEN_TOOLS.has(tool)) {
    errors.push(`${where}.tool "${tool}" is forbidden: PIXO never runs shell commands`);
    return null;
  }
  const spec = TOOL_SPECS[tool];
  if (!spec) {
    errors.push(`${where}.tool "${tool}" is not a registered tool`);
    return null;
  }

  const allowedKeys = new Set(['tool', ...Object.keys(spec.args)]);
  for (const key of Object.keys(step)) {
    if (!allowedKeys.has(key)) {
      errors.push(`${where} has unknown argument "${key}" for tool "${tool}"`);
    }
  }

  const clean = { tool };
  for (const [name, argSpec] of Object.entries(spec.args)) {
    const present = Object.prototype.hasOwnProperty.call(step, name) && step[name] !== undefined;
    if (!present) {
      if (argSpec.required) errors.push(`${where}.${name} is required for ${tool}`);
      continue;
    }
    const value = step[name];
    if (argSpec.type === 'string') {
      validateStringArg(name, value, argSpec, where, errors);
      if (typeof value === 'string') {
        clean[name] = argSpec.preserve ? value : value.trim();
      }
    } else if (argSpec.type === 'boolean') {
      if (typeof value !== 'boolean') errors.push(`${where}.${name} must be true or false`);
      else clean[name] = value;
    } else if (argSpec.type === 'number') {
      const num = Number(value);
      if (typeof value !== 'number' || !Number.isFinite(num)) {
        errors.push(`${where}.${name} must be a number`);
      } else if (argSpec.min !== undefined && num < argSpec.min) {
        errors.push(`${where}.${name} must be at least ${argSpec.min}`);
      } else if (argSpec.max !== undefined && num > argSpec.max) {
        errors.push(`${where}.${name} must be at most ${argSpec.max}`);
      } else {
        clean[name] = Math.floor(num);
      }
    } else if (argSpec.type === 'enum') {
      if (typeof value === 'string' && isRefString(value) && argSpec.refs !== false) {
        clean[name] = value.trim();
      } else if (!argSpec.values.includes(value)) {
        errors.push(`${where}.${name} must be one of: ${argSpec.values.join(', ')}`);
      } else {
        clean[name] = value;
      }
    } else if (argSpec.type === 'fileArray') {
      validateFileArray(name, value, where, errors);
      if (Array.isArray(value)) {
        clean[name] = value.map((f) => ({
          path: String(f?.path || ''),
          content: String(f?.content ?? ''),
        }));
      }
    } else if (argSpec.type === 'any') {
      if (
        value === null ||
        (typeof value !== 'string' && typeof value !== 'object' && typeof value !== 'number')
      ) {
        errors.push(`${where}.${name} has an unsupported type`);
      } else if (typeof value === 'string' && value.length > AGENT_MAX_CONTENT_CHARS) {
        errors.push(`${where}.${name} is too long`);
      } else {
        clean[name] = value;
      }
    }
  }
  return clean;
}

/**
 * Validate a canonical Action AST plan: { type: 'answer'|'actions', reply, steps }.
 * Returns { ok, plan, errors }.
 */
export function validateActionPlan(plan) {
  const errors = [];
  if (!plan || typeof plan !== 'object' || Array.isArray(plan)) {
    return { ok: false, plan: null, errors: ['Plan must be a JSON object'] };
  }
  const type = plan.type === 'actions' ? 'actions' : plan.type === 'answer' ? 'answer' : '';
  if (!type) errors.push('Plan type must be "answer" or "actions"');
  const reply = typeof plan.reply === 'string' ? plan.reply.trim().slice(0, 500) : '';
  const rawSteps = plan.steps === undefined ? [] : plan.steps;
  if (!Array.isArray(rawSteps)) {
    errors.push('Plan steps must be an array');
    return { ok: false, plan: null, errors };
  }
  if (rawSteps.length > AGENT_MAX_STEPS) {
    errors.push(`Plan has too many steps (max ${AGENT_MAX_STEPS})`);
  }
  const steps = [];
  rawSteps.forEach((rawStep, index) => {
    if (!rawStep || typeof rawStep !== 'object' || Array.isArray(rawStep)) {
      errors.push(`steps[${index}] must be an object`);
      return;
    }
    const clean = validateStepArgs(rawStep, index, errors);
    if (clean) steps.push(clean);
  });
  if (type === 'actions' && rawSteps.length === 0) {
    errors.push('An actions plan needs at least one step');
  }
  if (errors.length > 0) {
    return { ok: false, plan: null, errors };
  }
  return {
    ok: true,
    plan: {
      type: steps.length > 0 ? 'actions' : type === 'actions' ? 'actions' : 'answer',
      reply,
      steps,
    },
    errors: [],
  };
}

/**
 * Normalize a raw model response into the canonical Action AST.
 * Accepts { say, do:[...] } (primary) and { type, reply, steps } (legacy/repair).
 */
export function normalizeRawPlan(raw) {
  if (!raw || typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, plan: null, errors: ['Model response was not a JSON object'] };
  }
  const rawReply =
    typeof raw.say === 'string'
      ? raw.say
      : typeof raw.reply === 'string'
        ? raw.reply
        : typeof raw.message === 'string'
          ? raw.message
          : '';
  const rawSteps = Array.isArray(raw.do)
    ? raw.do
    : Array.isArray(raw.steps)
      ? raw.steps
      : raw.do === undefined && raw.steps === undefined
        ? []
        : null;
  if (rawSteps === null) {
    return { ok: false, plan: null, errors: ['"do" must be an array of steps'] };
  }
  const flattened = rawSteps.map((step) => {
    if (!step || typeof step !== 'object' || Array.isArray(step)) return step;
    // Accept nested { tool, args: {...} } as a fallback shape.
    if (step.args && typeof step.args === 'object' && !Array.isArray(step.args)) {
      const { args, ...rest } = step;
      return { ...rest, ...args };
    }
    return step;
  });
  const canonical = {
    type: flattened.length > 0 ? 'actions' : 'answer',
    reply: rawReply,
    steps: flattened,
  };
  return validateActionPlan(canonical);
}

function argsToPrompt() {
  return [
    'open_app{app}',
    'open_url{url}',
    'open_path{path}',
    'find_file{query}',
    'read_file{path}',
    'read_screen{}',
    'read_clipboard{}',
    'read_page{url?}',
    'write_notepad{filename?,content}',
    'write_file{path,content,overwrite?,openInVscode?}',
    'scaffold_project{projectName,files:[{path,content}]}',
    'open_in_vscode{path?}',
    'deliverable{kind(csv|slides|doc|md),filename,content}',
    'web_search{query,limit?}',
    'pick_best{items,criterion}',
    'generate{instruction,input?}',
    'run_macro{macroId(git_status|toggle_dark_mode|toggle_mute|kill_port_3000|empty_trash)}',
  ].join('\n');
}

export const PLANNER_SYSTEM_PROMPT = [
  'You are PIXO, an online desktop agent. Turn the user request into one JSON plan.',
  'Return ONLY JSON: {"say":"short reply","do":[{"tool":"...",...args}]}.',
  'Rules:',
  '- Use only the listed tools. Never invent tools or shell commands.',
  '- "do" is an ordered list. Use [] for a plain answer.',
  '- Copy filenames, URLs, names, numbers, and constraints exactly. Keep all requested items.',
  '- Follow-ups use state refs: {{state.lastAnswer}}, {{state.lastCreatedFile}}, {{state.lastFileContent}}, {{state.lastUrl}}, {{state.lastNote}}, {{step0.text}}, {{step0.items}}, {{step0.path}}, {{last.text}}, {{last.url}}.',
  '- When text is needed (song, plan, code, summary, reply), write complete content directly in the step. Use generate only when the source text is known only at run time (screen, clipboard, file, webpage).',
  '- Never guess screen/page content: read it first, then reference it.',
  '- Do not ask the user questions in the plan. PIXO asks permission before sensitive or destructive steps.',
  '- If the request is a question or chat, return a direct answer with "do": [].',
  'Tools:',
  argsToPrompt(),
  'Examples:',
  'Open VS Code and create a React component called Header -> {"say":"Opening VS Code and creating Header.","do":[{"tool":"open_app","app":"vscode"},{"tool":"write_file","path":"Header.jsx","content":"..."}]}',
  'Write a song about rain and save it in Notepad -> {"say":"Writing the song and saving it in Notepad.","do":[{"tool":"write_notepad","filename":"rain_song","content":"..."}]}',
  'Make an exam study plan for next week and save it -> {"say":"Creating your study plan.","do":[{"tool":"deliverable","kind":"md","filename":"exam_study_plan","content":"..."}]}',
  'Find free alternatives to Notion and open the best result -> {"say":"Searching for free alternatives.","do":[{"tool":"web_search","query":"free alternatives to Notion"},{"tool":"pick_best","items":"{{step0.items}}","criterion":"best free alternative to Notion"},{"tool":"open_url","url":"{{last.url}}"}]}',
  'Summarise this webpage and save the important points -> {"say":"Reading the page.","do":[{"tool":"read_screen"},{"tool":"generate","instruction":"Summarise the important points as short bullets","input":"{{step0.text}}"},{"tool":"write_notepad","filename":"webpage_summary","content":"{{last.text}}"}]}',
  'If "repair" is present, fix every listed error and return the complete corrected plan.',
].join('\n');

export const SELECT_SYSTEM_PROMPT = [
  'Pick the single best search result for the goal.',
  'Return ONLY JSON: {"index":<0-based index>,"reason":"short reason"}.',
].join('\n');

export const GENERATE_SYSTEM_PROMPT = [
  'You are PIXO. Complete the instruction using the provided input.',
  'Return ONLY JSON: {"text":"complete result"}.',
  'Follow the instruction exactly. Keep all important details. Output clean plain text.',
].join('\n');

function argSchema(spec) {
  if (spec.type === 'string') return { type: 'string' };
  if (spec.type === 'boolean') return { type: 'boolean' };
  if (spec.type === 'number') return { type: 'number' };
  if (spec.type === 'enum') return { type: 'string', enum: spec.values };
  if (spec.type === 'any') return { type: 'string' };
  if (spec.type === 'fileArray') {
    return {
      type: 'array',
      items: {
        type: 'object',
        properties: { path: { type: 'string' }, content: { type: 'string' } },
        required: ['path', 'content'],
      },
    };
  }
  return { type: 'string' };
}

export const PLANNER_RESPONSE_SCHEMA = (() => {
  const stepProps = { tool: { type: 'string', enum: TOOL_NAMES } };
  for (const spec of Object.values(TOOL_SPECS)) {
    for (const [name, argSpec] of Object.entries(spec.args)) {
      if (!stepProps[name]) stepProps[name] = argSchema(argSpec);
    }
  }
  return {
    type: 'object',
    properties: {
      say: { type: 'string' },
      do: {
        type: 'array',
        items: {
          type: 'object',
          properties: stepProps,
          required: ['tool'],
        },
      },
    },
    required: ['say'],
  };
})();

export const SELECT_RESPONSE_SCHEMA = {
  type: 'object',
  properties: {
    index: { type: 'integer' },
    reason: { type: 'string' },
  },
  required: ['index', 'reason'],
};

export const GENERATE_RESPONSE_SCHEMA = {
  type: 'object',
  properties: { text: { type: 'string' } },
  required: ['text'],
};

function capString(value, max) {
  if (typeof value !== 'string') return undefined;
  return value.length > max ? value.slice(0, max) : value;
}

/**
 * Strip large or unexpected fields before sending a prepared request to an LLM.
 * Keeps the user's exact input and constraints; trims context to a safe size.
 */
export function compactPreparedRequest(prepared, maxChars = 9000) {
  const src = prepared && typeof prepared === 'object' ? prepared : {};
  const stateIn = src.state && typeof src.state === 'object' ? src.state : {};
  const state = {};
  for (const key of [
    'lastCreatedFile',
    'lastUrl',
    'lastNote',
    'lastTask',
    'lastProvider',
  ]) {
    const value = capString(stateIn[key], 600);
    if (value) state[key] = value;
  }
  const lastAnswer = capString(stateIn.lastAnswer, 2000);
  if (lastAnswer) state.lastAnswer = lastAnswer;
  const lastFileContent = capString(stateIn.lastFileContent, 4000);
  if (lastFileContent) state.lastFileContent = lastFileContent;
  if (Array.isArray(stateIn.createdFiles)) {
    state.createdFiles = stateIn.createdFiles.slice(-5).map((f) => String(f).slice(0, 300));
  }
  if (Array.isArray(stateIn.openedUrls)) {
    state.openedUrls = stateIn.openedUrls.slice(-5).map((u) => String(u).slice(0, 500));
  }

  const out = {
    v: Number(src.v) || AGENT_PROTOCOL_VERSION,
    input: String(src.input || '').slice(0, 4000),
    now: capString(src.now, 32) || new Date().toISOString().slice(0, 10),
  };
  if (Array.isArray(src.anchors) && src.anchors.length) {
    out.anchors = src.anchors.slice(0, 24).map((a) => String(a).slice(0, 240));
  }
  if (Array.isArray(src.constraints) && src.constraints.length) {
    out.constraints = src.constraints.slice(0, 8).map((c) => String(c).slice(0, 300));
  }
  if (Array.isArray(src.history) && src.history.length) {
    out.history = src.history.slice(-6).map((turn) => ({
      r: turn?.r === 'a' || turn?.role === 'assistant' ? 'a' : 'u',
      t: String(turn?.t ?? turn?.text ?? '').slice(0, 400),
    }));
  }
  if (Array.isArray(src.memory) && src.memory.length) {
    out.memory = src.memory.slice(0, 5).map((m) => String(m).slice(0, 300));
  }
  if (Object.keys(state).length) out.state = state;

  let json = JSON.stringify(out);
  if (json.length <= maxChars) return out;
  // Trim context first, never input.
  if (out.memory) {
    out.memory = out.memory.slice(0, 2);
    json = JSON.stringify(out);
  }
  if (json.length > maxChars && out.history) {
    out.history = out.history.slice(-2);
    json = JSON.stringify(out);
  }
  if (json.length > maxChars && out.state) {
    delete out.state.lastFileContent;
    json = JSON.stringify(out);
  }
  if (json.length > maxChars && out.memory) delete out.memory;
  if (json.length > maxChars && out.history) delete out.history;
  if (json.length > maxChars) {
    out.constraints = (out.constraints || []).slice(0, 3);
    out.anchors = (out.anchors || []).slice(0, 8);
  }
  if (out.state && Object.keys(out.state).length === 0) delete out.state;
  return out;
}

export function buildPlannerUserPrompt(prepared, repair) {
  const compact = compactPreparedRequest(prepared);
  const payload = { request: compact };
  if (repair && typeof repair === 'object') payload.repair = repair;
  return JSON.stringify(payload);
}

export function buildSelectUserPrompt({ criterion, items }) {
  const compactItems = (Array.isArray(items) ? items : []).slice(0, 8).map((item, index) => ({
    i: index,
    title: String(item?.title || '').slice(0, 140),
    url: String(item?.url || '').slice(0, 400),
    snippet: String(item?.snippet || '').slice(0, 220),
  }));
  return JSON.stringify({
    goal: String(criterion || '').slice(0, 300),
    results: compactItems,
  });
}

export function buildGenerateUserPrompt({ instruction, input }) {
  let textInput = '';
  if (typeof input === 'string') {
    textInput = input;
  } else if (Array.isArray(input)) {
    textInput = input
      .map((entry) => {
        if (typeof entry === 'string') return entry;
        if (entry && typeof entry === 'object') {
          return [entry.title, entry.url, entry.snippet].filter(Boolean).join(' | ');
        }
        return String(entry ?? '');
      })
      .join('\n');
  } else if (input && typeof input === 'object') {
    textInput = JSON.stringify(input);
  }
  textInput = textInput.slice(0, 12000);
  return JSON.stringify({
    instruction: String(instruction || '').slice(0, 600),
    input: textInput,
  });
}
