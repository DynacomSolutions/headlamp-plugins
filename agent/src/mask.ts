/**
 * Masks secrets in everything the server returns: tool results, A2UI payloads,
 * diagnosis reports and log lines. Patterns lean towards masking, because a
 * masked word the model needed costs less than a leaked credential.
 *
 * Mask before you cut a text. A cut can remove the part that a pattern needs to see a secret.
 */

export const MASK = '[masked]';

/** Shared secret words used for object/env field names, text `key=value` pairs and flags. */
const SECRET_WORDS = [
  'passw(?:or)?d',
  'passwd',
  'pwd',
  'passphrase',
  'secret',
  'token',
  'api[_-]?key',
  'access[_-]?key',
  'private[_-]?key',
  'encryption[_-]?key',
  'client[_-]?secret',
  'credential',
  'authorization',
  'basic[_-]?auth',
  'auth[_-]?token',
  'cookie',
  'session[_-]?id',
  'signing[_-]?key',
  'dsn',
  'webhook[_-]?url',
  'connection[_-]?string',
];
/** The secret words in a `key=value` pair and in a command line flag. */
const WORD = SECRET_WORDS.join('|');
/** Names of fields, env vars and keys whose values are secret whatever they look like. */
const SECRET_NAME = new RegExp(`(${WORD}|^auth$)`, 'i');

/** `pass` as the last word of a name: `pass`, `DB_PASS`, `redis.pass`. Not `bypass`. */
const PASS_NAME = /(^|[^a-z0-9])pass\d*$/i;
/** The same in camel case: `smtpPass`. */
const PASS_CAMEL = /[a-z0-9]Pass\d*$/;

/** Names that contain a secret word but describe a reference, not a value. */
const SAFE_NAME = /(secretname|secretref|secretkeyref|tokenpath|token_path|tokenfile|token_file|secretkey$|keyref|^tokenreviews?$|auth.*(mode|method|type|enabled)|serviceaccount)/i;

function secretName(name: string): boolean {
  return (SECRET_NAME.test(name) || PASS_NAME.test(name) || PASS_CAMEL.test(name)) && !SAFE_NAME.test(name);
}

const SEPARATOR = String.raw`(\s{0,64}[=:]\s{0,64})`;
/** A value that is masked whole stays as it is, so a second pass changes nothing. */
const NOT_MASKED = String.raw`(?!\[masked\]|"\[masked\]"|'\[masked\]'|\\{1,15}"\[masked\]\\{1,15}")`;
/** A nested key prefix (`DB_PASS: token: X`, `auth:\n  smtpPass: X`, `auth: {password: X}`, `auth: password = X`) is masked together with its value. */
const NESTED_PREFIX = String.raw`(?:[\[{]\s{0,8}){0,4}[^\s,;&"'}\]\[=:]{1,128}\s{0,64}[=:]\s{0,64}`;
/** A quoted value (including escaped JSON quotes), or one word (with any nested key-value pairs). A quote with no end (a line that was cut) counts as part of the word. */
const VALUE = String.raw`${NOT_MASKED}(?:${NESTED_PREFIX})*(?:"(?:[^"\\]|\\[\s\S])*"(?:(?<=[=:]\s{0,8}")(?:${NESTED_PREFIX})*(?:"[^"\n]*"|'[^'\n]*'|\\{0,15}["']?[^\s,;&"'}\]]+)["']?)?|'(?:[^'\\]|\\[\s\S])*'(?:(?<=[=:]\s{0,8}')(?:${NESTED_PREFIX})*(?:"[^"\n]*"|'[^'\n]*'|\\{0,15}["']?[^\s,;&"'}\]]+)["']?)?|(?<es>\\{1,15})"(?:(?!(?<!\\)\k<es>")[^\n])*(?:\k<es>"|$|(?=\n))|["'](?:${NESTED_PREFIX})+(?:"(?:[^"\\]|\\[\s\S])*"|'(?:[^'\\]|\\[\s\S])*'|\\{0,15}["']?[^\s,;&"'}\]]+)|["']?[^\s,;&"'}\]]+)`;
/** The first segment of a Cookie or Set-Cookie header (`name=value`, or a bare token followed by `;`), and any following pair or attribute. */
const COOKIE_PAIR = String.raw`[^\s;,"'}\]{[(=:]+=(?:"[^"\n]*"|[^\s;,"'}\]]*)`;
const COOKIE_PART = String.raw`[^\s;,"'}\]=]+(?:=(?:"[^"\n]*"|[^\s;,"'}\]]*))?`;
const COOKIE_HEADER = String.raw`(?:${COOKIE_PAIR}(?:[^\S\n]{0,16};[^\S\n]{0,16}${COOKIE_PART})*|[^\s;,"'}\]{[(=:]+(?:[^\S\n]{0,16};[^\S\n]{0,16}${COOKIE_PART})+)`;
/** A flag whose next word is a secret. `--password-file` names a path, so it does not match. */
const FLAG = String.raw`--?[\w-]{0,64}?(?:${WORD}|(?<![a-z])pass|requirepass)`;
const SECRET_FLAG = new RegExp(`^${FLAG}$`, 'i');

/**
 * JSON Web Tokens (Kubernetes service account tokens are JWTs). A word that only starts like one matches too, without the
 * group. So a long word is read once, and not again from each place in it that looks like a start.
 */
const JWT = /\beyJ[\w-]{8,}(\.eyJ[\w-]{8,}\.[\w-]{6,})?/g;

/** `"key": "value"` in JSON text, and `'key': 'value'` in the text form of a Python dict. A value that was cut has no end quote. */
const PAIR = /(["'])([^"'\\\n]{1,128})\1(\s{0,64}:\s{0,64})(["'])((?:(?!\4)[^\\\n]|\\.)*\\?)(\4|$|(?=\n))/g;
/** The same pair inside a JSON string, where each quote has backslashes in front of it. */
const ESCAPED_PAIR = /(?<!\\)(\\{1,15})"([^"\\\n]{1,128})\1"(\s{0,64}:\s{0,64})\1"((?:(?!(?<!\\)\1")[^\n])*)(\1"|$|(?=\n))/g;
/** `"name": "DB_PASSWORD", "value": "x"`: an env var in JSON text, for example in an annotation that holds a manifest. */
const ENV_PAIR =
  /((?<!\\)(\\{0,15})"name\2"\s{0,64}:\s{0,64}\2"([^"\\\n]{1,128})\2"\s{0,64},\s{0,64}\2"value\2"\s{0,64}:\s{0,64}\2")((?:(?!(?<!\\)\2")[^\n])*)(?:\2"|$|(?=\n))/g;

/**
 * Masks the pairs of JSON text by the name of the key, with the rule for the fields of an object. An empty value stays
 * empty. The value of any other key can hold JSON text itself, so it is searched too. Each level of that has quotes
 * with a different number of backslashes, which limits the depth.
 */
function maskPairs(text: string): string {
  return text
    .replace(PAIR, (match: string, quote: string, key: string, colon: string, open: string, value: string, close: string) => {
      if (!value) return match;
      const head = `${quote}${key}${quote}${colon}${open}`;
      return secretName(key) ? `${head}${MASK}${open}` : `${head}${maskPairs(value)}${close}`;
    })
    .replace(ESCAPED_PAIR, (match: string, slashes: string, key: string, colon: string, value: string, close: string) => {
      if (!value) return match;
      const head = `${slashes}"${key}${slashes}"${colon}${slashes}"`;
      return secretName(key) ? `${head}${MASK}${slashes}"` : `${head}${maskPairs(value)}${close}`;
    })
    .replace(ENV_PAIR, (match: string, head: string, slashes: string, name: string, value: string) => (value && secretName(name) ? `${head}${MASK}${slashes}"` : match));
}

/**
 * The time of each pattern grows with the length of the text, not with its square: a part that can run over a long
 * unbroken string has an upper bound, or the match consumes what it read. A key pattern starts at the secret word, so
 * nothing scans the text in front of it.
 */
const PATTERNS: Array<[RegExp, string]> = [
  // PEM private keys and certificates' private parts, whole blocks.
  [/-----BEGIN [A-Z0-9 ]*PRIVATE KEY-----[\s\S]*?(-----END [A-Z0-9 ]*PRIVATE KEY-----|$)/g, MASK],
  // Tokens with a recognisable prefix.
  [/\b(sk|pk|rk)-(ant-|proj-|live_|test_)?[A-Za-z0-9_-]{16,}/g, MASK],
  [/\b(ghp|gho|ghu|ghs|ghr|github_pat)_[A-Za-z0-9_]{20,}/g, MASK],
  [/\bglpat-[A-Za-z0-9_-]{16,}/g, MASK],
  [/\bxox[abprs]-[A-Za-z0-9-]{10,}/g, MASK],
  [/\b(AKIA|ASIA)[0-9A-Z]{16}\b/g, MASK],
  [/\bAIza[0-9A-Za-z_-]{30,}/g, MASK],
  [/\baisg_[A-Za-z0-9_-]{8,}/g, MASK],
  [/\btskey-[A-Za-z0-9-]{10,}/g, MASK],
  [/\bnpm_[A-Za-z0-9]{30,}/g, MASK],
  [/\bAgE[A-Za-z0-9+/=]{40,}/g, MASK], // sealed-secrets ciphertext
  // Authorization headers and bearer tokens.
  [/\b(authorization|proxy-authorization|x-api-key|api-key)(\s*[:=]\s*)("?)(bearer |basic |token )?[^\s,;"]+/gi, `$1$2$3${MASK}`],
  [/\bbearer\s+[A-Za-z0-9._~+/=-]{8,}/gi, `Bearer ${MASK}`],
  // user:password@ and :password@ in URLs, up to the last @ before the path.
  [/\b([a-z][a-z0-9+.-]{0,31}:\/\/[^\s:/@]{0,256}):[^\s/"'<>]{1,1024}@/gi, `$1:${MASK}@`],
  // The same with a slash in the password. `host:8080/path@x` is a port and a path, not a password.
  [/\b([a-z][a-z0-9+.-]{0,31}:\/\/[^\s:/@]{0,256}):(?!\d{1,5}[/?#])[^\s@"'<>]{1,512}@/gi, `$1:${MASK}@`],
  // Query parameters that carry credentials.
  [/([?&](?:access_token|token|key|api_key|apikey|sig|signature|password|secret|code)=)[^&\s"']+/gi, `$1${MASK}`],
];

/** These run after the pairs of JSON text, so that a quoted key gets the exact rule for names first. */
const KEY_PATTERNS: Array<[RegExp, string]> = [
  // --password value, and the same as two items of a list: ["--password", "value"].
  [new RegExp(String.raw`(?<![\w-])(${FLAG}[^\S\n]{1,64})(?!-|[=:]\s)${NOT_MASKED}(?:"(?:[^"\\\n]|\\.)*"|'[^'\n]*'|\\{1,15}"[^"\n]*"|["']?[^\s"'\\]+)`, 'gi'), `$1${MASK}`],
  [new RegExp(String.raw`(?<![\w-])(${FLAG}\\{0,15}["']\s{0,64},\s{0,64}\\{0,15}["'])(?!-)${NOT_MASKED}[^"'\\\n]+`, 'gi'), `$1${MASK}`],
  // Cookie and Set-Cookie headers carry semicolon-separated pairs on one line, so mask the whole header value.
  [new RegExp(String.raw`\b((?:set-)?cookie)([^\S\n]{0,64}:[^\S\n]{0,64})${NOT_MASKED}${COOKIE_HEADER}`, 'gi'), `$1$2${MASK}`],
  // key=value and key: value where the key says it is secret, DB_PASS=value and smtpPass: value.
  [new RegExp(String.raw`((?:${WORD})[\w.-]{0,128}|(?<![a-z0-9])(?:pass\d{0,4}|auth(?![a-z0-9]|::)))${SEPARATOR}${VALUE}`, 'gi'), `$1$2${MASK}`],
  [new RegExp(String.raw`((?<=[a-z0-9])Pass\d{0,4})${SEPARATOR}${VALUE}`, 'g'), `$1$2${MASK}`],
];

export function maskText(text: string): string {
  let out = text.replace(JWT, (word: string, rest?: string) => (rest ? MASK : word));
  for (const [pattern, replacement] of PATTERNS) out = out.replace(pattern, replacement);
  out = maskPairs(out);
  for (const [pattern, replacement] of KEY_PATTERNS) out = out.replace(pattern, replacement);
  return out;
}

/**
 * Returns a deep copy of `value` with every string masked. Object fields whose
 * name says they are secret are masked whole, Kubernetes `env` entries
 * (`{name, value}`) are masked by the variable's name, and the item after a
 * secret flag in a list (`["--password", "x"]` in `args`) is masked whole.
 */
export function mask<T>(value: T): T {
  return walk(value, undefined) as T;
}

function walk(value: unknown, key: string | undefined, inSecret = false): unknown {
  const isSecret = inSecret || (!!key && secretName(key));
  if (typeof value === 'string') {
    if (isSecret && value.length > 0 && !(key && SAFE_NAME.test(key))) return MASK;
    return maskText(value);
  }
  if (Array.isArray(value)) {
    return value.map((item, i) => {
      const before: unknown = value[i - 1];
      const secret = typeof item === 'string' && item !== '' && !item.startsWith('-') && typeof before === 'string' && SECRET_FLAG.test(before);
      return secret ? MASK : walk(item, key, isSecret);
    });
  }
  if (value && typeof value === 'object') {
    const obj = value as Record<string, unknown>;
    // Kubernetes env var, header or generic name/value pair.
    if (typeof obj.name === 'string' && 'value' in obj && secretName(obj.name)) {
      const copy: Record<string, unknown> = {};
      for (const [k, v] of Object.entries(obj)) copy[k] = k === 'value' ? (typeof v === 'string' && v.length > 0 ? MASK : walk(v, k, true)) : walk(v, k, isSecret);
      return copy;
    }
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(obj)) out[k] = walk(v, k, isSecret && !SAFE_NAME.test(k));
    return out;
  }
  return value;
}
