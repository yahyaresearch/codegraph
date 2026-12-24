export type RiskSeverity = 'critical' | 'high' | 'medium' | 'low';

export interface RiskRule {
  id: string;
  languages: string[] | '*';
  severity: RiskSeverity;
  category: 'injection' | 'xss' | 'crypto' | 'auth' | 'network' | 'reliability' | 'unsafe' | 'config';
  regex: RegExp;
  message: string;
  fixHint: string;
}

export const RISK_RULES: RiskRule[] = [
  // JS / TS
  { id: 'js-eval', languages: ['javascript', 'typescript', 'jsx', 'tsx'], severity: 'critical', category: 'injection', regex: /\beval\s*\(/, message: 'Use of eval() allows arbitrary code execution.', fixHint: 'Replace eval() with JSON.parse(), structured dispatch maps, or explicit parsers.' },
  { id: 'js-new-function', languages: ['javascript', 'typescript', 'jsx', 'tsx'], severity: 'high', category: 'injection', regex: /\bnew\s+Function\s*\(/, message: 'Dynamic code generation via new Function().', fixHint: 'Avoid compiling runtime strings into executable functions.' },
  { id: 'js-innerhtml', languages: ['javascript', 'typescript', 'jsx', 'tsx'], severity: 'high', category: 'xss', regex: /\.innerHTML\s*=(?!=)/, message: 'Direct innerHTML assignment can introduce XSS if input is unescaped.', fixHint: 'Use textContent or escape all dynamic values with escapeHtml().' },
  { id: 'js-document-write', languages: ['javascript', 'typescript', 'jsx', 'tsx'], severity: 'medium', category: 'xss', regex: /\bdocument\.write\s*\(/, message: 'document.write() can cause XSS and block page rendering.', fixHint: 'Use DOM APIs such as createElement() and appendChild().' },
  { id: 'js-child-exec', languages: ['javascript', 'typescript'], severity: 'high', category: 'injection', regex: /\bexec(?:Sync)?\s*\(\s*[`'"].*\$\{/, message: 'Shell command built with string interpolation risks command injection.', fixHint: 'Use spawn() or execFile() with an arguments array and shell: false.' },
  { id: 'js-tls-disabled', languages: ['javascript', 'typescript'], severity: 'critical', category: 'network', regex: /rejectUnauthorized\s*:\s*false/, message: 'TLS certificate verification is disabled.', fixHint: 'Remove rejectUnauthorized: false and configure proper CA certificates.' },
  { id: 'js-cors-wildcard', languages: ['javascript', 'typescript'], severity: 'medium', category: 'config', regex: /['"]Access-Control-Allow-Origin['"]\s*[,:]\s*['"]\*['"]/, message: 'Wildcard CORS header permits any origin to read responses.', fixHint: 'Restrict Access-Control-Allow-Origin to same-origin or an explicit allowlist.' },
  { id: 'js-proto-pollution', languages: ['javascript', 'typescript'], severity: 'medium', category: 'unsafe', regex: /__proto__|constructor\.prototype/, message: 'Direct prototype manipulation can cause prototype pollution.', fixHint: 'Use Object.create(null) or Map for dynamic key-value dictionaries.' },
  { id: 'js-weak-random', languages: ['javascript', 'typescript'], severity: 'low', category: 'crypto', regex: /Math\.random\s*\(\).*(token|secret|id|key|password|otp)/i, message: 'Math.random() is not cryptographically secure.', fixHint: 'Use crypto.randomBytes() or crypto.randomUUID() for security-sensitive values.' },
  // Python
  { id: 'py-eval', languages: ['python'], severity: 'critical', category: 'injection', regex: /\beval\s*\(/, message: 'Python eval() executes arbitrary code.', fixHint: 'Use ast.literal_eval() for safe literal parsing.' },
  { id: 'py-exec', languages: ['python'], severity: 'critical', category: 'injection', regex: /\bexec\s*\(/, message: 'Python exec() executes arbitrary code.', fixHint: 'Replace dynamic exec() with structured functions.' },
  { id: 'py-pickle', languages: ['python'], severity: 'high', category: 'unsafe', regex: /\bpickle\.loads?\s*\(/, message: 'Unpickling untrusted data allows remote code execution.', fixHint: 'Use JSON or msgpack instead of pickle for untrusted payloads.' },
  { id: 'py-yaml-load', languages: ['python'], severity: 'high', category: 'unsafe', regex: /\byaml\.load\s*\((?![^)]*SafeLoader)/, message: 'yaml.load() without SafeLoader can execute arbitrary objects.', fixHint: 'Use yaml.safe_load() instead.' },
  { id: 'py-shell-true', languages: ['python'], severity: 'high', category: 'injection', regex: /subprocess\.\w+\([^)]*shell\s*=\s*True/, message: 'subprocess with shell=True risks command injection.', fixHint: 'Pass a list of arguments and set shell=False.' },
  { id: 'py-bare-except', languages: ['python'], severity: 'low', category: 'reliability', regex: /^\s*except\s*:\s*$/, message: 'Bare except catches system exits and masks real errors.', fixHint: 'Catch specific exception types such as except ValueError:.' },
  { id: 'py-debug-true', languages: ['python'], severity: 'medium', category: 'config', regex: /\bDEBUG\s*=\s*True\b/, message: 'Debug mode appears enabled in code.', fixHint: 'Read DEBUG flags from environment variables and default to False.' },
  // Rust / C / C++ / Go / Java / PHP
  { id: 'rs-unsafe', languages: ['rust'], severity: 'medium', category: 'unsafe', regex: /\bunsafe\s*\{/, message: 'Unsafe Rust block bypasses memory safety guarantees.', fixHint: 'Minimize unsafe scope and document all safety invariants.' },
  { id: 'c-unsafe-str', languages: ['c', 'cpp'], severity: 'high', category: 'unsafe', regex: /\b(strcpy|strcat|gets|sprintf)\s*\(/, message: 'Unbounded C string function risks buffer overflow.', fixHint: 'Use strncpy, strncat, fgets, or snprintf with explicit buffer bounds.' },
  { id: 'php-eval', languages: ['php'], severity: 'critical', category: 'injection', regex: /\b(eval|shell_exec|passthru)\s*\(/, message: 'Dangerous PHP execution function detected.', fixHint: 'Avoid shell execution or validate arguments strictly with escapeshellarg().' },
  { id: 'java-runtime-exec', languages: ['java', 'kotlin'], severity: 'high', category: 'injection', regex: /Runtime\.getRuntime\(\)\.exec\(/, message: 'Runtime.exec() can be vulnerable to command injection.', fixHint: 'Use ProcessBuilder with explicit argument lists.' },
  { id: 'csharp-sql-concat', languages: ['csharp'], severity: 'high', category: 'injection', regex: /SqlCommand\s*\([^)]*\+/, message: 'Possible SQL concatenation in SqlCommand.', fixHint: 'Use parameterized SQL queries.' },
  // Cross-language
  { id: 'any-sql-concat', languages: ['javascript', 'typescript', 'python', 'java', 'php', 'csharp', 'go', 'ruby'], severity: 'high', category: 'injection', regex: /\b(SELECT|INSERT|UPDATE|DELETE)\b[^;\n]{0,80}\$\{|\b(SELECT|INSERT|UPDATE|DELETE)\b[^;\n]{0,60}['"]\s*\+\s*\w+/i, message: 'Possible SQL query built via string concatenation or interpolation.', fixHint: 'Always use parameterized queries (? or $1 placeholders).' },
  { id: 'any-weak-hash', languages: '*', severity: 'medium', category: 'crypto', regex: /\b(createHash\s*\(\s*['"](?:md5|sha1)['"]\)|hashlib\.(?:md5|sha1)\s*\(|MessageDigest\.getInstance\s*\(\s*['"](?:MD5|SHA-?1)['"]\))/i, message: 'Weak cryptographic hash (MD5/SHA-1) detected.', fixHint: 'Use SHA-256 or SHA-512 for integrity, and scrypt/argon2/bcrypt for passwords.' },
  { id: 'any-http-url', languages: ['javascript', 'typescript', 'python', 'go', 'java', 'php', 'yaml', 'json'], severity: 'low', category: 'network', regex: /['"]http:\/\/(?!localhost|127\.0\.0\.1|0\.0\.0\.0|schemas\.|www\.w3\.org)[A-Za-z0-9.-]+/i, message: 'Plain unencrypted http:// URL detected.', fixHint: 'Use https:// for external network calls.' },
  { id: 'any-hardcoded-ip', languages: ['javascript', 'typescript', 'python', 'go', 'java', 'php', 'csharp'], severity: 'low', category: 'config', regex: /['"](?:(?:10|192\.168)\.\d{1,3}\.\d{1,3}\.\d{1,3}|172\.(?:1[6-9]|2\d|3[01])\.\d{1,3}\.\d{1,3})['"]/, message: 'Hardcoded private IP address found.', fixHint: 'Move hostnames and IPs into environment or workspace configuration.' },
  { id: 'any-chmod-777', languages: ['shell', 'dockerfile', 'javascript', 'typescript', 'python'], severity: 'medium', category: 'config', regex: /\bchmod\s+(?:-R\s+)?0?777\b/, message: 'Overly permissive file mode 0777 grants world write access.', fixHint: 'Use least-privilege modes such as 0755 or 0644.' },
];

