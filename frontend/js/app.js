// TraceIQ frontend logic: navigation, rules engine, results, follow-up Q&A, history, reports.
    // =========================================================================
    // STATE & PERSISTENCE
    // =========================================================================
    const STORAGE_KEY = 'traceiq_analyses_v1';
    const THEME_KEY = 'traceiq_theme_v1';
    let currentAnalysis = null;
    let selectedFileName = '';

    const SECTION_TITLES = {
      'overview': 'Overview',
      'log-analysis': 'Log Analysis',
      'code-trace': 'Code Trace',
      'performance': 'Performance Analysis',
      'security': 'Security Analysis',
      'analysis-results': 'Analysis Results',
      'follow-up': 'Follow-up Questions',
      'history': 'Analysis History',
      'reports': 'Reports',
      'help': 'Help'
    };

    // =========================================================================
    // THEME MANAGEMENT (Top-Right Toggle in Dashboard)
    // =========================================================================
    function applyTheme(theme) {
      const isDark = theme === 'dark';
      document.documentElement.classList.toggle('dark', isDark);
      document.getElementById('themeIcon').textContent = isDark ? '☀️' : '🌙';
      document.getElementById('themeText').textContent = isDark ? 'Light Mode' : 'Dark Mode';
      localStorage.setItem(THEME_KEY, theme);
    }

    function toggleTheme() {
      const next = document.documentElement.classList.contains('dark') ? 'light' : 'dark';
      applyTheme(next);
    }

    // =========================================================================
    // NAVIGATION & OVERLAY DRAWER
    // =========================================================================
    function showLanding() {
      closeSidebar();
      document.getElementById('dashboardView').classList.add('hidden');
      document.getElementById('landingView').classList.remove('hidden');
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    function openDashboard(initialSection = 'overview') {
      document.getElementById('landingView').classList.add('hidden');
      document.getElementById('dashboardView').classList.remove('hidden');
      navigateSection(initialSection);
    }

    function openDashboardAndLoadSample() {
      openDashboard('log-analysis');
      loadSampleLog('checkout');
      runDiagnosticAnalysis('LOG_ANALYSIS');
    }

    function toggleSidebar() {
      const drawer = document.getElementById('sidebarDrawer');
      const isClosed = drawer.classList.contains('-translate-x-full');
      if (isClosed) {
        drawer.classList.remove('-translate-x-full');
        document.getElementById('sidebarOverlay').classList.remove('hidden');
      } else {
        closeSidebar();
      }
    }

    function closeSidebar() {
      document.getElementById('sidebarDrawer').classList.add('-translate-x-full');
      document.getElementById('sidebarOverlay').classList.add('hidden');
    }

    function navigateSection(sectionId) {
      document.querySelectorAll('.dash-section').forEach(sec => sec.classList.add('hidden'));
      const target = document.getElementById('sec-' + sectionId);
      if (target) target.classList.remove('hidden');

      document.querySelectorAll('#sidebarNav .nav-item').forEach(btn => {
        const active = btn.dataset.sec === sectionId;
        btn.classList.toggle('bg-blue-50', active);
        btn.classList.toggle('dark:bg-blue-950/70', active);
        btn.classList.toggle('text-blue-600', active);
        btn.classList.toggle('dark:text-blue-400', active);
        btn.classList.toggle('text-slate-700', !active);
        btn.classList.toggle('dark:text-slate-300', !active);
      });

      document.getElementById('headerSectionLabel').textContent = SECTION_TITLES[sectionId] || 'Workspace';
      closeSidebar();
      window.scrollTo({ top: 0, behavior: 'smooth' });
    }

    function showToast(msg) {
      const el = document.getElementById('toastBanner');
      el.textContent = msg;
      el.classList.remove('hidden');
      clearTimeout(el._timer);
      el._timer = setTimeout(() => el.classList.add('hidden'), 3000);
    }

    // =========================================================================
    // SAMPLE DATA LOADERS FOR DEMONSTRATIONS
    // =========================================================================
    const SAMPLES = {
      checkout: {
        title: 'Checkout Service Production Failure (ORD-1042)',
        env: 'Production · Java Spring Boot · PostgreSQL',
        text: `2026-12-11 10:14:01 INFO  [CheckoutController] Starting checkout flow for order ORD-1042
2026-12-11 10:14:02 INFO  [OrderService] Validating inventory and customer session for ORD-1042
2026-12-11 10:14:03 ERROR [OrderService] Database connection timeout after 30000ms
com.traceiq.demo.DatabaseTimeoutException: HikariPool-1 - Connection is not available, request timed out after 30000ms
    at com.traceiq.demo.OrderRepository.findOrder(OrderRepository.java:84)
    at com.traceiq.demo.OrderService.createOrder(OrderService.java:122)
2026-12-11 10:14:04 WARN  [PaymentService] Payment request delayed: upstream OrderService dependency unavailable
2026-12-11 10:14:05 ERROR [PaymentService] Payment processing failed for order ORD-1042: upstream order record locked/missing
2026-12-11 10:14:06 ERROR [CheckoutController] Checkout failed for order ORD-1042 with HTTP 503
2026-12-11 10:14:07 INFO  [RetryHandler] Scheduling exponential backoff retry for ORD-1042`
      },
      healthy: {
        title: 'Order & Payment Health Check (Clean Run)',
        env: 'Production · Java Spring Boot · All Services Healthy',
        text: `2026-12-11 11:05:01 INFO  [CheckoutController] Received checkout request for order ORD-2099
2026-12-11 11:05:01 INFO  [OrderService] Inventory verified for 2 items (14ms)
2026-12-11 11:05:02 INFO  [OrderRepository] Order ORD-2099 persisted cleanly in PostgreSQL (9ms)
2026-12-11 11:05:02 INFO  [PaymentService] Payment authorized successfully (txn_id=TXN-99412, 82ms)
2026-12-11 11:05:03 INFO  [NotificationService] Confirmation email queued for customer
2026-12-11 11:05:03 INFO  [CheckoutController] Checkout completed with HTTP 200 OK (total=118ms)`
      },
      memory: {
        title: 'Report Worker OutOfMemoryError Crash',
        env: 'Staging · JVM Worker Node-03',
        text: `2026-12-11 14:20:10 INFO  [ExportWorker] Starting bulk CSV export job JOB-889 (450,000 rows)
2026-12-11 14:20:18 WARN  [GCMonitor] GC overhead limit approaching: heap usage at 94% (3890MB / 4096MB)
2026-12-11 14:20:24 ERROR [ExportWorker] java.lang.OutOfMemoryError: Java heap space
    at java.base/java.util.Arrays.copyOf(Arrays.java:3512)
    at com.traceiq.demo.ReportBuilder.serializeAllRows(ReportBuilder.java:210)
2026-12-11 14:20:25 FATAL [WorkerSupervisor] Worker process terminated unexpectedly (exit code 137)`
      }
    };

    function loadSampleLog(key) {
      const s = SAMPLES[key] || SAMPLES.checkout;
      document.getElementById('logTitleInput').value = s.title;
      document.getElementById('logEnvInput').value = s.env;
      document.getElementById('logTextarea').value = s.text;
      selectedFileName = '';
      document.getElementById('logFileBadge').classList.add('hidden');
      showToast(key === 'healthy' ? 'Sample healthy log loaded (0 errors).' : 'Sample failure log loaded.');
    }

    function loadSampleCodeTrace() {
      document.getElementById('codeTraceInput').value = `public OrderSummary buildSummary(Order order) {
    // Suspicious: order.getCustomer() can return null for guest checkouts
    String email = order.getCustomer().getEmail().trim();
    return new OrderSummary(order.getId(), email);
}

Exception in thread "http-nio-8080-exec-4" java.lang.NullPointerException: Cannot invoke "com.traceiq.model.Customer.getEmail()" because the return value of "com.traceiq.model.Order.getCustomer()" is null
    at com.traceiq.service.OrderSummaryService.buildSummary(OrderSummaryService.java:47)
    at com.traceiq.controller.OrderController.getSummary(OrderController.java:92)`;
      showToast('Sample Java NullPointerException trace loaded.');
    }

    function loadSamplePerfLog() {
      document.getElementById('perfInput').value = `2026-12-11 16:02:11 WARN  [HikariPool-1] Thread starvation or clock leap detected (housekeeper delta=4210ms)
2026-12-11 16:02:14 WARN  [CatalogService] Slow SQL query detected: SELECT * FROM products took 4850ms
2026-12-11 16:02:19 ERROR [ApiGateway] Upstream read timed out after 5000ms for GET /api/v1/catalog/search
2026-12-11 16:02:22 WARN  [JVMMonitor] Heap utilization at 89% (1820MB / 2048MB), G1 Young GC pause 640ms`;
      showToast('Sample performance & latency log loaded.');
    }

    function loadSampleSecurityLog() {
      document.getElementById('securityInput').value = `2026-12-11 18:40:01 WARN  [AuthService] Failed login attempt for user 'admin@traceiq.io' from 203.0.113.45 (invalid credentials)
2026-12-11 18:40:03 WARN  [AuthService] Failed login attempt for user 'admin@traceiq.io' from 203.0.113.45 (invalid credentials)
2026-12-11 18:40:05 ERROR [AuthService] Account temporarily locked after repeated authentication failures (HTTP 401)
2026-12-11 18:40:12 ERROR [ApiGateway] HTTP 403 Forbidden: Access denied to /api/v1/admin/export-users (insufficient role permissions)`;
      showToast('Sample security & access-denied log loaded.');
    }

    function clearLogForm() {
      document.getElementById('logTitleInput').value = '';
      document.getElementById('logEnvInput').value = '';
      document.getElementById('logTextarea').value = '';
      document.getElementById('logFileInput').value = '';
      selectedFileName = '';
      document.getElementById('logFileBadge').classList.add('hidden');
      showToast('Log form cleared.');
    }

    function handleLogFileSelect(event) {
      const file = event.target.files[0];
      if (!file) return;
      if (file.size > 10 * 1024 * 1024) {
        showToast('File exceeds the 10 MB limit.');
        event.target.value = '';
        return;
      }
      const reader = new FileReader();
      reader.onload = () => {
        document.getElementById('logTextarea').value = String(reader.result || '');
        selectedFileName = file.name;
        if (!document.getElementById('logTitleInput').value.trim()) {
          document.getElementById('logTitleInput').value = file.name;
        }
        const badge = document.getElementById('logFileBadge');
        badge.textContent = `Loaded: ${file.name} (${(file.size / 1024).toFixed(1)} KB)`;
        badge.classList.remove('hidden');
        showToast(`Loaded "${file.name}". Click Analyze Logs to inspect.`);
      };
      reader.onerror = () => showToast('Could not read the selected file.');
      reader.readAsText(file);
    }

    // =========================================================================
    // DIAGNOSTIC PATTERN RULES ENGINE
    // =========================================================================
    const FAILURE_RULES = [
      {
        category: 'Database Connection & Pool Exhaustion',
        severity: 'CRITICAL',
        regex: /DatabaseTimeoutException|HikariPool|connection pool|could not connect to server|SQLTransientConnectionException|too many connections|deadlock|JDBC|database connection/i,
        explanation: 'The application could not acquire an active database connection before the configured timeout expired. Once database requests stall, dependent downstream services fail in a cascade.',
        suggestions: [
          'Inspect database server availability, CPU/IOPS load, and active connection counts.',
          'Check connection pool sizing (e.g., HikariCP maximum-pool-size) and look for unclosed transactions or long-running locks.',
          'Review slow SQL queries executed immediately before the pool exhaustion timestamp.'
        ]
      },
      {
        category: 'Memory Exhaustion / JVM Heap Space Crash',
        severity: 'CRITICAL',
        regex: /OutOfMemoryError|Java heap space|GC overhead limit|OOMKilled|MemoryError|exit code 137/i,
        explanation: 'The runtime process exhausted its allocated memory ceiling, triggering aggressive garbage collection pauses followed by an abrupt out-of-memory termination.',
        suggestions: [
          'Capture and analyze a heap dump to identify large object retention or unbounded in-memory collections.',
          'Stream large exports or batch datasets in chunks rather than loading entire payloads into memory.',
          'Verify container memory limits and JVM -Xmx heap flags match workload requirements.'
        ]
      },
      {
        category: 'Null Reference / Unhandled NullPointerException',
        severity: 'HIGH',
        regex: /NullPointerException|Cannot invoke .* because .* is null|TypeError: Cannot read propert|NoneType|nil pointer/i,
        explanation: 'Code attempted to dereference an object or property that evaluated to null at runtime without a defensive guard check.',
        suggestions: [
          'Inspect the exact class, method, and line number at the top of the stack trace.',
          'Validate optional relationships (such as guest checkouts or missing API fields) before invoking nested getters.',
          'Add unit tests covering null or partial input payloads.'
        ]
      },
      {
        category: 'Upstream Timeout & Latency Bottleneck',
        severity: 'HIGH',
        regex: /timed out|timeout|deadline exceeded|upstream.*unavailable|Slow SQL|thread starvation|HTTP 503|HTTP 504/i,
        explanation: 'An upstream service call or database operation exceeded its latency budget, causing caller threads to block and fail.',
        suggestions: [
          'Compare timestamps across caller and callee services to pinpoint which dependency stalled first.',
          'Configure bounded timeouts, circuit breakers, and jittered retries to prevent cascading thread exhaustion.',
          'Optimize slow queries or add caching on high-latency endpoints.'
        ]
      },
      {
        category: 'Authentication & Access Control Anomaly',
        severity: 'HIGH',
        regex: /Failed login|invalid credentials|HTTP 401|HTTP 403|Forbidden|Access denied|unauthorized|Account temporarily locked/i,
        explanation: 'Repeated authentication failures or unauthorized access attempts were recorded. This may indicate misconfigured service credentials or suspicious brute-force/enumeration activity.',
        suggestions: [
          'Verify the source IP addresses and user accounts involved in the 401/403 sequence.',
          'Confirm API tokens, secrets, and RBAC role assignments if requests originate from an internal service.',
          'Ensure rate limiting, account lockout thresholds, and security audit alerts are active.'
        ]
      },
      {
        category: 'Network / DNS / Socket Failure',
        severity: 'HIGH',
        regex: /UnknownHostException|Connection refused|Connection reset|broken pipe|Name or service not known|ECONNREFUSED/i,
        explanation: 'A network socket or DNS lookup failed while attempting to reach a target host or port.',
        suggestions: [
          'Verify target service health, listening ports, and DNS resolution from the host environment.',
          'Inspect firewall rules, security groups, and TLS/proxy configurations.'
        ]
      },
      {
        category: 'Storage / Disk Space / Permission Error',
        severity: 'CRITICAL',
        regex: /No space left on device|disk full|Permission denied|EACCES|AccessDeniedException|Read-only file system/i,
        explanation: 'Filesystem writes or reads failed due to exhausted disk capacity or insufficient OS file permissions.',
        suggestions: [
          'Check disk utilization (df -h) and rotate large log or temporary files.',
          'Verify service user ownership and read/write permissions on target directories.'
        ]
      },
      {
        category: 'Rate Limiting / API Throttling (HTTP 429)',
        severity: 'MEDIUM',
        regex: /HTTP 429|Too Many Requests|rate limit|throttl/i,
        explanation: 'An external or internal API rejected requests because traffic exceeded configured rate quotas.',
        suggestions: [
          'Implement exponential backoff with jitter when handling HTTP 429 responses.',
          'Batch outgoing API calls or request a quota increase if traffic growth is expected.'
        ]
      }
    ];

    function runDiagnosticAnalysis(mode) {
      let rawText = '';
      let title = '';
      if (mode === 'CODE_TRACE') {
        rawText = document.getElementById('codeTraceInput').value.trim();
        title = 'Code Trace Inspection';
      } else if (mode === 'PERFORMANCE') {
        rawText = document.getElementById('perfInput').value.trim();
        title = 'Performance & Latency Analysis';
      } else if (mode === 'SECURITY') {
        rawText = document.getElementById('securityInput').value.trim();
        title = 'Security & Access Audit';
      } else {
        rawText = document.getElementById('logTextarea').value.trim();
        title = document.getElementById('logTitleInput').value.trim() || selectedFileName || 'Log Analysis Session';
      }

      if (!rawText) {
        showToast('Please paste logs/code or upload a file before analyzing.');
        return;
      }

      const lines = rawText.split(/\r?\n/).filter(l => l.trim().length > 0);
      const errorLines = lines.filter(l => /\b(ERROR|FATAL|CRITICAL|WARN|WARNING|Exception|Error:|failed|failure|denied|timed out)\b/i.test(l));
      const matchedRules = [];

      for (const rule of FAILURE_RULES) {
        const evidence = lines.filter(l => rule.regex.test(l));
        if (evidence.length > 0) {
          matchedRules.push({ ...rule, evidence: evidence.slice(0, 6) });
        }
      }

      const sevOrder = { CRITICAL: 4, HIGH: 3, MEDIUM: 2, LOW: 1 };
      matchedRules.sort((a, b) => (sevOrder[b.severity] || 0) - (sevOrder[a.severity] || 0));

      const services = [...new Set((rawText.match(/\[([A-Za-z0-9_.-]+)\]/g) || []).map(s => s.slice(1, -1)))];
      const isHealthy = matchedRules.length === 0 && errorLines.length === 0;
      const primary = matchedRules[0] || null;

      const severityCounts = { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 };
      matchedRules.forEach(m => {
        if (severityCounts[m.severity] !== undefined) severityCounts[m.severity] += 1;
      });
      if (!isHealthy && matchedRules.length === 0 && errorLines.length > 0) {
        severityCounts.MEDIUM = 1;
      }

      const record = {
        id: 'TIQ-' + String(Date.now()).slice(-6),
        title,
        mode,
        timestamp: new Date().toLocaleString(),
        isHealthy,
        severity: isHealthy ? 'HEALTHY' : (primary ? primary.severity : 'MEDIUM'),
        category: isHealthy ? 'Healthy / No Errors' : (primary ? primary.category : 'Unclassified Warning / Error'),
        rootCauseTitle: isHealthy
          ? 'No Errors Found — All Logged Operations Healthy'
          : (primary ? primary.category : 'Unclassified Error Signal Detected'),
        rootCauseDesc: isHealthy
          ? 'TraceIQ scanned all supplied log entries and detected zero errors, exceptions, timeouts, or warning patterns.'
          : (primary
              ? primary.explanation
              : 'TraceIQ detected error-like log lines that do not match a known failure signature. Review the verbatim lines below and surrounding application context.'),
        evidence: isHealthy ? [] : (primary ? primary.evidence : errorLines.slice(0, 6)),
        timeline: (isHealthy ? lines : (errorLines.length ? errorLines : lines)).slice(0, 8).map((line, i) => {
          const tsMatch = line.match(/\b\d{4}-\d{2}-\d{2}[T ]\d{2}:\d{2}:\d{2}\b|\b\d{2}:\d{2}:\d{2}\b/);
          return {
            time: tsMatch ? tsMatch[0] : `Event #${i + 1}`,
            text: line.slice(0, 180),
            isCritical: !isHealthy && /\b(ERROR|FATAL|CRITICAL|Exception|timed out|OutOfMemoryError)\b/i.test(line)
          };
        }),
        relatedPatterns: matchedRules.slice(1),
        suggestions: isHealthy
          ? [
              'No remediation required — all inspected log lines indicate normal execution.',
              'Continue monitoring latency metrics and error rates across dependent services.'
            ]
          : (primary
              ? primary.suggestions
              : [
                  'Inspect the earliest error entry and preceding INFO/DEBUG events.',
                  'Include full stack traces and service timestamps for deeper correlation.'
                ]),
        confidenceNote: isHealthy
          ? 'High confidence (100% of scanned lines are clean informational logs with zero error tokens).'
          : (primary
              ? `High pattern confidence based on ${primary.evidence.length} matching log line(s). Verify against live infrastructure metrics before applying production changes.`
              : 'Moderate confidence: error tokens were found without a specific known exception signature.'),
        services,
        totalLines: lines.length,
        errorLineCount: errorLines.length,
        severityCounts,
        rawExcerpt: rawText.slice(0, 15000),
        chatHistory: []
      };

      analyzeWithBackend(record, rawText, mode).then(showAnalysis);
    }

    function showAnalysis(record) {
      currentAnalysis = record;
      saveAnalysisToStorage(record);
      refreshDashboardStatsAndHistory();
      renderAnalysisResults(record);
      navigateSection('analysis-results');
      showToast(record.isHealthy ? 'Analysis complete: No errors detected!' : `Root cause identified: ${record.category}`);

    }

    function renderAnalysisResults(r) {
      document.getElementById('resultsEmptyState').classList.add('hidden');
      document.getElementById('resultsContent').classList.remove('hidden');

      document.getElementById('resIdBadge').textContent = `ID: ${r.id}`;
      document.getElementById('resModeBadge').textContent = r.mode.replace('_', ' ');
      document.getElementById('resTimestamp').textContent = r.timestamp;
      document.getElementById('resTitle').textContent = r.title;

      const sevBadge = document.getElementById('resSeverityBadge');
      sevBadge.textContent = r.isHealthy ? '✓ HEALTHY · 0 ERRORS' : `${r.severity} · ${r.errorLineCount} ISSUE(S)`;
      sevBadge.className = `px-3.5 py-1.5 rounded-full text-xs font-extrabold tracking-wide uppercase ${getSeverityClasses(r.severity)}`;

      const rootCard = document.getElementById('resRootCauseCard');
      const rootHeader = document.getElementById('resRootCauseHeader');
      const healthyBox = document.getElementById('healthyBannerBox');

      if (r.isHealthy) {
        rootCard.classList.remove('border-l-rose-500', 'border-l-amber-500');
        rootCard.classList.add('border-l-emerald-500');
        rootHeader.className = 'flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-emerald-600 dark:text-emerald-400';
        rootHeader.innerHTML = '<span>A. Diagnostic Status — Healthy</span>';
        healthyBox.classList.remove('hidden');
      } else {
        rootCard.classList.remove('border-l-emerald-500');
        rootCard.classList.add(r.severity === 'CRITICAL' ? 'border-l-rose-500' : 'border-l-amber-500');
        rootHeader.className = 'flex items-center gap-2 text-xs font-bold uppercase tracking-wider text-rose-600 dark:text-rose-400';
        rootHeader.innerHTML = '<span>A. Probable Root Cause</span>';
        healthyBox.classList.add('hidden');
      }

      document.getElementById('resRootCauseTitle').textContent = r.rootCauseTitle;
      document.getElementById('resRootCauseDesc').textContent = r.rootCauseDesc;
      document.getElementById('resClassification').textContent = r.category;
      document.getElementById('resSeverityText').textContent = r.isHealthy ? 'None (Healthy)' : r.severity;
      document.getElementById('resLineCount').textContent = String(r.totalLines);
      document.getElementById('resErrorCount').textContent = String(r.errorLineCount);

      // Supporting Evidence
      const evEl = document.getElementById('resEvidenceList');
      if (r.isHealthy) {
        evEl.innerHTML = `<div class="p-3 rounded-xl bg-emerald-50/70 dark:bg-emerald-950/40 border border-emerald-200 dark:border-emerald-800 text-emerald-700 dark:text-emerald-300 font-sans text-xs font-semibold">✓ Zero error or warning lines present in the log.</div>`;
      } else if (!r.evidence.length) {
        evEl.innerHTML = `<div class="text-xs text-slate-500 dark:text-slate-400 font-sans">No specific exception lines isolated.</div>`;
      } else {
        evEl.innerHTML = r.evidence.map(line => `
          <div class="p-2.5 rounded-xl bg-rose-50/70 dark:bg-rose-950/30 border border-rose-200/80 dark:border-rose-900/60 text-rose-900 dark:text-rose-200 break-all leading-relaxed">
            ${escapeHtml(line)}
          </div>
        `).join('');
      }

      // Chronological Timeline
      const tlEl = document.getElementById('resTimelineList');
      tlEl.innerHTML = r.timeline.map(ev => `
        <div class="flex items-start gap-3 text-xs">
          <span class="font-mono text-[11px] font-semibold ${ev.isCritical ? 'text-rose-600 dark:text-rose-400' : r.isHealthy ? 'text-emerald-600 dark:text-emerald-400' : 'text-blue-600 dark:text-blue-400'} shrink-0 pt-0.5">${escapeHtml(ev.time)}</span>
          <span class="w-2 h-2 rounded-full mt-1.5 shrink-0 ${ev.isCritical ? 'bg-rose-500' : r.isHealthy ? 'bg-emerald-500' : 'bg-blue-500'}"></span>
          <span class="text-slate-700 dark:text-slate-300 break-all leading-relaxed">${escapeHtml(ev.text)}</span>
        </div>
      `).join('');

      // Related Error Patterns
      const relEl = document.getElementById('resRelatedPatterns');
      if (r.isHealthy) {
        relEl.innerHTML = `<div class="text-xs text-emerald-700 dark:text-emerald-300 font-medium">No secondary or cascading failure patterns detected.</div>`;
      } else if (!r.relatedPatterns.length) {
        relEl.innerHTML = `<div class="text-xs text-slate-500 dark:text-slate-400">No additional distinct error categories detected beyond the primary finding.</div>`;
      } else {
        relEl.innerHTML = r.relatedPatterns.map(p => `
          <div class="p-3 rounded-xl bg-slate-50 dark:bg-slate-950 border border-slate-200 dark:border-slate-800">
            <div class="flex items-center justify-between gap-2">
              <strong class="text-xs text-slate-900 dark:text-white">${escapeHtml(p.category)}</strong>
              <span class="px-2 py-0.5 rounded-full text-[10px] font-bold ${getSeverityClasses(p.severity)}">${p.severity}</span>
            </div>
            <p class="text-xs text-slate-600 dark:text-slate-400 mt-1">${escapeHtml(p.explanation)}</p>
          </div>
        `).join('');
      }

      // Suggestions
      document.getElementById('resSuggestionsList').innerHTML = r.suggestions.map(s => `<li>${escapeHtml(s)}</li>`).join('');

      // Confidence & Components
      document.getElementById('resConfidenceText').textContent = r.confidenceNote;
      const compEl = document.getElementById('resComponentsList');
      compEl.innerHTML = r.services.length
        ? r.services.map(s => `<span class="px-2.5 py-1 rounded-lg font-mono text-xs font-semibold ${r.isHealthy ? 'bg-emerald-50 text-emerald-700 dark:bg-emerald-950/60 dark:text-emerald-300 border border-emerald-200 dark:border-emerald-800' : 'bg-slate-100 dark:bg-slate-800 text-slate-700 dark:text-slate-200'}">${escapeHtml(s)}</span>`).join('')
        : '<span class="text-xs text-slate-500 dark:text-slate-400">No bracketed service tags found.</span>';

      // Reports Section Metadata
      document.getElementById('reportActiveTitle').textContent = `${r.title} (${r.id})`;
      document.getElementById('reportActiveMeta').textContent = `Severity: ${r.isHealthy ? 'HEALTHY' : r.severity} · Classification: ${r.category} · Generated: ${r.timestamp}`;

      renderVisualGraphs(r);
      renderChatTranscript(r);
    }

    function getSeverityClasses(sev) {
      switch (sev) {
        case 'HEALTHY':
          return 'bg-emerald-100 text-emerald-800 dark:bg-emerald-950/80 dark:text-emerald-300 border border-emerald-300 dark:border-emerald-800';
        case 'CRITICAL':
          return 'bg-rose-100 text-rose-800 dark:bg-rose-950/80 dark:text-rose-300 border border-rose-300 dark:border-rose-800';
        case 'HIGH':
          return 'bg-amber-100 text-amber-800 dark:bg-amber-950/80 dark:text-amber-300 border border-amber-300 dark:border-amber-800';
        case 'MEDIUM':
          return 'bg-blue-100 text-blue-800 dark:bg-blue-950/80 dark:text-blue-300 border border-blue-300 dark:border-blue-800';
        default:
          return 'bg-slate-100 text-slate-700 dark:bg-slate-800 dark:text-slate-300 border border-slate-300 dark:border-slate-700';
      }
    }

    // =========================================================================
    // VISUAL ANALYTICS GRAPHS & COMPONENT FLOW
    // =========================================================================
    function renderVisualGraphs(r) {
      const donutEl = document.getElementById('categoryDonutChart');
      const legendEl = document.getElementById('categoryDonutLegend');
      const totalEl = document.getElementById('donutTotalCount');

      if (r.isHealthy) {
        donutEl.style.background = 'conic-gradient(#10b981 0% 100%)';
        totalEl.textContent = '0';
        legendEl.innerHTML = `
          <div class="flex items-center justify-between gap-2">
            <span class="flex items-center gap-2 text-emerald-700 dark:text-emerald-300 font-semibold">
              <span class="w-2.5 h-2.5 rounded-sm bg-emerald-500"></span>Healthy (0 Errors)
            </span>
            <span class="font-mono font-bold text-emerald-600 dark:text-emerald-400">100%</span>
          </div>`;
      } else {
        const categories = [];
        if (r.category) categories.push({ label: r.category, count: Math.max(1, r.evidence.length) });
        r.relatedPatterns.forEach(p => categories.push({ label: p.category, count: 1 }));
        if (categories.length === 0) categories.push({ label: 'Unclassified Warning/Error', count: Math.max(1, r.errorLineCount) });

        const palette = ['#e11d48', '#f59e0b', '#2563eb', '#06b6d4', '#8b5cf6'];
        const totalSignals = categories.reduce((sum, c) => sum + c.count, 0);
        totalEl.textContent = String(totalSignals);

        let acc = 0;
        const stops = categories.map((c, i) => {
          const pct = (c.count / totalSignals) * 100;
          const start = acc.toFixed(1);
          acc += pct;
          const end = acc.toFixed(1);
          return `${palette[i % palette.length]} ${start}% ${end}%`;
        });
        donutEl.style.background = `conic-gradient(${stops.join(', ')})`;
        legendEl.innerHTML = categories.map((c, i) => `
          <div class="flex items-center justify-between gap-2">
            <span class="flex items-center gap-2 text-slate-700 dark:text-slate-300 truncate">
              <span class="w-2.5 h-2.5 rounded-sm shrink-0" style="background:${palette[i % palette.length]}"></span>
              <span class="truncate">${escapeHtml(c.label)}</span>
            </span>
            <span class="font-mono font-bold text-slate-900 dark:text-white shrink-0">${c.count}</span>
          </div>
        `).join('');
      }

      // Severity Bar Chart
      const barsEl = document.getElementById('severityBarChart');
      const levels = [
        { key: 'CRITICAL', color: 'bg-rose-500' },
        { key: 'HIGH', color: 'bg-amber-500' },
        { key: 'MEDIUM', color: 'bg-blue-500' },
        { key: 'LOW', color: 'bg-emerald-500' }
      ];
      const maxVal = Math.max(1, ...levels.map(l => r.severityCounts[l.key] || 0));
      barsEl.innerHTML = levels.map(l => {
        const val = r.severityCounts[l.key] || 0;
        const heightPct = val === 0 ? 6 : Math.max(16, Math.round((val / maxVal) * 100));
        return `
          <div class="flex-1 flex flex-col items-center justify-end h-full gap-1.5">
            <span class="font-mono text-xs font-bold text-slate-700 dark:text-slate-200">${val}</span>
            <div class="w-full max-w-[36px] rounded-t-lg ${l.color} transition-all duration-300" style="height:${heightPct}%"></div>
            <span class="text-[10px] font-bold tracking-wider text-slate-500 dark:text-slate-400">${l.key}</span>
          </div>
        `;
      }).join('');

      // Component Relationship Flow
      const flowEl = document.getElementById('componentFlowDiagram');
      if (!r.services.length) {
        flowEl.innerHTML = '<div class="text-xs text-slate-500 dark:text-slate-400 py-4">No bracketed service tags (e.g., [OrderService]) detected in log.</div>';
      } else {
        const rootSvc = r.evidence[0] ? ((r.evidence[0].match(/\[([A-Za-z0-9_.-]+)\]/) || [])[1] || '') : '';
        flowEl.innerHTML = r.services.slice(0, 5).map((svc, idx) => {
          const isRoot = !r.isHealthy && svc === rootSvc;
          const badge = r.isHealthy
            ? '<span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-emerald-100 text-emerald-700 dark:bg-emerald-950 dark:text-emerald-300">OK</span>'
            : isRoot
              ? '<span class="text-[10px] font-bold px-2 py-0.5 rounded-full bg-rose-100 text-rose-700 dark:bg-rose-950 dark:text-rose-300">ROOT CAUSE</span>'
              : '<span class="text-[10px] font-semibold px-2 py-0.5 rounded-full bg-slate-100 text-slate-600 dark:bg-slate-800 dark:text-slate-300">OBSERVED</span>';
          return `
            <div class="flex items-center justify-between px-3 py-2 rounded-xl border ${isRoot ? 'border-rose-400 dark:border-rose-800 bg-rose-50/60 dark:bg-rose-950/30' : r.isHealthy ? 'border-emerald-200 dark:border-emerald-900/60 bg-emerald-50/40 dark:bg-emerald-950/20' : 'border-slate-200 dark:border-slate-800 bg-slate-50 dark:bg-slate-950'} text-xs">
              <span class="font-mono font-bold text-slate-800 dark:text-slate-100">${idx + 1}. ${escapeHtml(svc)}</span>
              ${badge}
            </div>
          `;
        }).join('');
      }
    }

    // =========================================================================
    // FOLLOW-UP QUESTIONS ASSISTANT (Context-Grounded)
    // =========================================================================
    function renderChatTranscript(r) {
      const box = document.getElementById('chatMessages');
      const banner = document.getElementById('followUpContextBanner');
      if (!r) {
        banner.textContent = 'Ask context-aware questions about your active analysis.';
        return;
      }
      banner.textContent = `Active Context: ${r.title} (${r.id}) — ${r.isHealthy ? 'Healthy (0 Errors)' : r.category}`;
      const baseWelcome = `
        <div class="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs sm:text-sm text-slate-700 dark:text-slate-200 max-w-2xl">
          <strong class="text-blue-600 dark:text-blue-400 block mb-1">TraceIQ Assistant</strong>
          Loaded context for <strong>${escapeHtml(r.title)}</strong>. Ask about the root cause, log evidence, event sequence, or next debugging steps.
        </div>`;
      const turns = (r.chatHistory || []).map(msg => {
        if (msg.role === 'user') {
          return `<div class="ml-auto p-3.5 rounded-xl bg-blue-600 text-white text-xs sm:text-sm max-w-xl shadow-sm">${escapeHtml(msg.text)}</div>`;
        }
        return `<div class="p-3.5 rounded-xl bg-white dark:bg-slate-900 border border-slate-200 dark:border-slate-800 text-xs sm:text-sm text-slate-700 dark:text-slate-200 max-w-2xl whitespace-pre-line"><strong class="text-blue-600 dark:text-blue-400 block mb-1">TraceIQ Assistant</strong>${escapeHtml(msg.text)}</div>`;
      }).join('');
      box.innerHTML = baseWelcome + turns;
      box.scrollTop = box.scrollHeight;
    }

    function askQuickQuestion(q) {
      document.getElementById('followUpInput').value = q;
      submitFollowUp();
    }

    function submitFollowUp() {
      const input = document.getElementById('followUpInput');
      const q = input.value.trim();
      if (!q) return;
      if (!currentAnalysis) {
        showToast('Please run or reopen an analysis before asking questions.');
        return;
      }
      const reply = generateContextAnswer(q, currentAnalysis);
      currentAnalysis.chatHistory = currentAnalysis.chatHistory || [];
      currentAnalysis.chatHistory.push({ role: 'user', text: q });
      currentAnalysis.chatHistory.push({ role: 'assistant', text: reply });
      updateAnalysisInStorage(currentAnalysis);
      input.value = '';
      renderChatTranscript(currentAnalysis);
    }

    function generateContextAnswer(question, r) {
      const q = question.toLowerCase();
      if (r.isHealthy) {
        return `No failures or errors were detected in "${r.title}". All ${r.totalLines} scanned log lines represent normal operational activity (${r.services.join(', ') || 'application components'}).`;
      }
      if (/cause|why|went wrong|root/.test(q)) {
        return `Probable Root Cause: ${r.rootCauseTitle}.\n\n${r.rootCauseDesc}\n\nPrimary Evidence:\n• ${r.evidence[0] || 'See evidence panel in Analysis Results.'}`;
      }
      if (/evidence|line|which log|proof/.test(q)) {
        return r.evidence.length
          ? `The primary log entries supporting "${r.category}" are:\n\n${r.evidence.map((e, i) => `${i + 1}. ${e}`).join('\n')}`
          : 'No specific matching exception lines were extracted beyond general error indicators.';
      }
      if (/simple|plain|explain|beginner/.test(q)) {
        return `In simple terms: ${r.rootCauseDesc} Because this core component stalled or failed first, dependent operations reported errors right after.`;
      }
      if (/first|fix|debug|investigate|next|prevent/.test(q)) {
        return `Recommended Investigation & Prevention Steps:\n\n${r.suggestions.map((s, i) => `${i + 1}. ${s}`).join('\n')}`;
      }
      if (/connect|cascade|related|sequence|timeline/.test(q)) {
        const rel = r.relatedPatterns.length
          ? `Secondary patterns detected: ${r.relatedPatterns.map(p => p.category).join(', ')}.`
          : 'No separate secondary categories were triggered, though multiple downstream lines failed.';
        return `Yes — the timeline shows "${r.category}" occurring first, followed by downstream service errors.\n\n${rel}\n\nObserved sequence:\n${r.timeline.slice(0, 5).map(t => `• [${t.time}] ${t.text}`).join('\n')}`;
      }
      return `Based on "${r.title}" (${r.severity}):\n• Root Cause: ${r.rootCauseTitle}\n• Evidence Lines: ${r.evidence.length}\n• First Step: ${r.suggestions[0] || 'Inspect the earliest error timestamp.'}`;
    }

    // =========================================================================
    // PERSISTENT STORAGE & HISTORY MANAGEMENT
    // =========================================================================
    function getStoredAnalyses() {
      try {
        return JSON.parse(localStorage.getItem(STORAGE_KEY) || '[]');
      } catch {
        return [];
      }
    }

    function saveAnalysisToStorage(record) {
      const list = getStoredAnalyses();
      list.unshift(record);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(list.slice(0, 50)));
    }

    function updateAnalysisInStorage(updated) {
      const list = getStoredAnalyses().map(item => item.id === updated.id ? updated : item);
      localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
    }

    function clearAllHistory() {
      localStorage.removeItem(STORAGE_KEY);
      currentAnalysis = null;
      refreshDashboardStatsAndHistory();
      document.getElementById('resultsContent').classList.add('hidden');
      document.getElementById('resultsEmptyState').classList.remove('hidden');
      showToast('Analysis history cleared.');
    }

    function reopenAnalysis(id) {
      const found = getStoredAnalyses().find(item => item.id === id);
      if (!found) return;
      currentAnalysis = found;
      renderAnalysisResults(found);
      navigateSection('analysis-results');
      showToast(`Reopened ${found.id}`);
    }

    function refreshDashboardStatsAndHistory() {
      const list = getStoredAnalyses();
      const total = list.length;
      const success = list.filter(x => x.isHealthy || x.category).length;
      const critical = list.filter(x => x.severity === 'CRITICAL' || x.severity === 'HIGH').length;

      document.getElementById('kpiTotal').textContent = String(total);
      document.getElementById('kpiSuccess').textContent = String(success);
      document.getElementById('kpiCritical').textContent = String(critical);

      // Overview Recent Activity List
      const recentBox = document.getElementById('overviewRecentList');
      if (!list.length) {
        recentBox.innerHTML = `<div class="text-sm text-slate-500 dark:text-slate-400 py-6 text-center border border-dashed border-slate-200 dark:border-slate-800 rounded-xl">No analyses performed yet. Click <strong>New Log Analysis</strong> to begin.</div>`;
      } else {
        recentBox.innerHTML = list.slice(0, 4).map(item => `
          <div onclick="reopenAnalysis('${escapeHtml(item.id)}')" class="p-3.5 rounded-xl bg-slate-50 dark:bg-slate-950 hover:bg-blue-50/60 dark:hover:bg-blue-950/30 border border-slate-200 dark:border-slate-800 flex items-center justify-between gap-3 cursor-pointer transition">
            <div class="min-w-0">
              <div class="text-sm font-bold text-slate-900 dark:text-white truncate">${escapeHtml(item.title)}</div>
              <div class="text-xs text-slate-500 dark:text-slate-400 mt-0.5">${escapeHtml(item.timestamp)} · ${escapeHtml(item.category)}</div>
            </div>
            <span class="px-2.5 py-1 rounded-full text-[10px] font-extrabold uppercase shrink-0 ${getSeverityClasses(item.severity)}">${escapeHtml(item.severity)}</span>
          </div>
        `).join('');
      }

      // History Table
      const tbody = document.getElementById('historyTableBody');
      if (!list.length) {
        tbody.innerHTML = `<tr><td colspan="7" class="py-8 text-center text-slate-500 dark:text-slate-400 text-sm">No saved analyses yet.</td></tr>`;
      } else {
        tbody.innerHTML = list.map(item => `
          <tr class="hover:bg-slate-50/80 dark:hover:bg-slate-950/50 transition">
            <td class="py-3.5 px-4 font-mono text-xs font-bold text-blue-600 dark:text-blue-400">${escapeHtml(item.id)}</td>
            <td class="py-3.5 px-4 font-semibold text-slate-900 dark:text-white">${escapeHtml(item.title)}</td>
            <td class="py-3.5 px-4 text-xs text-slate-500 dark:text-slate-400">${escapeHtml(item.timestamp)}</td>
            <td class="py-3.5 px-4 text-xs text-slate-700 dark:text-slate-300">${escapeHtml(item.category)}</td>
            <td class="py-3.5 px-4"><span class="px-2.5 py-0.5 rounded-full text-[10px] font-extrabold uppercase ${getSeverityClasses(item.severity)}">${escapeHtml(item.severity)}</span></td>
            <td class="py-3.5 px-4 text-xs font-semibold ${item.isHealthy ? 'text-emerald-600 dark:text-emerald-400' : 'text-slate-600 dark:text-slate-300'}">${item.isHealthy ? 'Healthy' : 'Completed'}</td>
            <td class="py-3.5 px-4 text-right space-x-2">
              <button onclick="reopenAnalysis('${escapeHtml(item.id)}')" class="px-3 py-1.5 rounded-lg bg-blue-600 hover:bg-blue-700 text-white text-xs font-semibold transition">Open</button>
            </td>
          </tr>
        `).join('');
      }
    }

    // =========================================================================
    // REPORT GENERATION (PDF, TXT & CLIPBOARD)
    // =========================================================================
    function buildPlainReport(r) {
      return [
        'TRACEIQ — AI-POWERED SOFTWARE FAILURE ROOT CAUSE REPORT',
        '=================================================================',
        `Analysis ID   : ${r.id}`,
        `Title         : ${r.title}`,
        `Mode          : ${r.mode}`,
        `Generated     : ${r.timestamp}`,
        `Severity      : ${r.severity}`,
        `Classification: ${r.category}`,
        '',
        'A. PROBABLE ROOT CAUSE',
        '-----------------------------------------------------------------',
        r.rootCauseTitle,
        r.rootCauseDesc,
        '',
        'D. SUPPORTING LOG EVIDENCE',
        '-----------------------------------------------------------------',
        ...(r.evidence.length ? r.evidence : ['Zero error lines detected.']),
        '',
        'E. CHRONOLOGICAL EVENT TIMELINE',
        '-----------------------------------------------------------------',
        ...r.timeline.map(t => `[${t.time}] ${t.text}`),
        '',
        'G. RECOMMENDED DEBUGGING SUGGESTIONS',
        '-----------------------------------------------------------------',
        ...r.suggestions.map((s, i) => `${i + 1}. ${s}`),
        '',
        'H. CONFIDENCE & DIAGNOSTIC LIMITATIONS',
        '-----------------------------------------------------------------',
        r.confidenceNote
      ].join('\n');
    }

    function downloadPdfReport() {
      if (!currentAnalysis) {
        showToast('Run or reopen an analysis first to download a PDF report.');
        return;
      }
      const r = currentAnalysis;
      try {
        if (window.jspdf && window.jspdf.jsPDF) {
          const { jsPDF } = window.jspdf;
          const doc = new jsPDF({ unit: 'pt', format: 'a4' });
          let y = 48;
          const margin = 44;
          const maxWidth = 507;

          const writeWrapped = (text, fontSize = 10, isBold = false, color = [30, 41, 59]) => {
            doc.setFont('helvetica', isBold ? 'bold' : 'normal');
            doc.setFontSize(fontSize);
            doc.setTextColor(...color);
            const lines = doc.splitTextToSize(String(text), maxWidth);
            for (const line of lines) {
              if (y > 780) {
                doc.addPage();
                y = 48;
              }
              doc.text(line, margin, y);
              y += fontSize + 5;
            }
          };

          writeWrapped('TRACEIQ — ROOT CAUSE ANALYSIS REPORT', 16, true, [37, 99, 235]);
          y += 4;
          writeWrapped(`ID: ${r.id}  |  Severity: ${r.severity}  |  Date: ${r.timestamp}`, 9, false, [100, 116, 139]);
          writeWrapped(`Incident: ${r.title}`, 12, true);
          y += 8;

          writeWrapped('A. PROBABLE ROOT CAUSE & CLASSIFICATION', 11, true, [37, 99, 235]);
          writeWrapped(`${r.rootCauseTitle} (${r.category})`, 10, true);
          writeWrapped(r.rootCauseDesc, 10, false);
          y += 8;

          writeWrapped('D. SUPPORTING LOG EVIDENCE', 11, true, [37, 99, 235]);
          (r.evidence.length ? r.evidence : ['No error lines detected — system healthy.']).forEach(ev => {
            writeWrapped(`• ${ev}`, 9, false, [51, 65, 85]);
          });
          y += 8;

          writeWrapped('E. EVENT TIMELINE', 11, true, [37, 99, 235]);
          r.timeline.forEach(ev => {
            writeWrapped(`[${ev.time}] ${ev.text}`, 9, false);
          });
          y += 8;

          writeWrapped('G. DEBUGGING SUGGESTIONS', 11, true, [37, 99, 235]);
          r.suggestions.forEach((s, idx) => {
            writeWrapped(`${idx + 1}. ${s}`, 10, false);
          });
          y += 8;

          writeWrapped('H. CONFIDENCE & LIMITATIONS', 11, true, [37, 99, 235]);
          writeWrapped(r.confidenceNote, 9, false, [100, 116, 139]);

          doc.save(`TraceIQ-Report-${r.id}.pdf`);
          showToast(`Downloaded TraceIQ-Report-${r.id}.pdf`);
          return;
        }
      } catch (e) {
        console.error('PDF fallback triggered:', e);
      }
      downloadTxtReport();
    }

    function downloadTxtReport() {
      if (!currentAnalysis) {
        showToast('Run or reopen an analysis first.');
        return;
      }
      const blob = new Blob([buildPlainReport(currentAnalysis)], { type: 'text/plain;charset=utf-8' });
      const url = URL.createObjectURL(blob);
      const a = document.createElement('a');
      a.href = url;
      a.download = `TraceIQ-Report-${currentAnalysis.id}.txt`;
      a.click();
      URL.revokeObjectURL(url);
      showToast('Downloaded TXT report.');
    }

    function copyReportSummary() {
      if (!currentAnalysis) {
        showToast('Run or reopen an analysis first.');
        return;
      }
      const ta = document.createElement('textarea');
      ta.value = buildPlainReport(currentAnalysis);
      document.body.appendChild(ta);
      ta.select();
      document.execCommand('copy');
      document.body.removeChild(ta);
      showToast('Report summary copied to clipboard.');
    }

    // =========================================================================
    // JAVA BACKEND ANALYSIS (falls back to the browser rules if unavailable)
    // =========================================================================
    const CLIENT_KEY = 'traceiq_client_v1';
    const BACKEND_MODES = { LOG_ANALYSIS: 'log', CODE_TRACE: 'code', PERFORMANCE: 'performance', SECURITY: 'security' };

    function getClientId() {
      let id = localStorage.getItem(CLIENT_KEY);
      if (!id) {
        id = Array.from(crypto.getRandomValues(new Uint8Array(16)), b => b.toString(16).padStart(2, '0')).join('');
        localStorage.setItem(CLIENT_KEY, id);
      }
      return id;
    }

    // Indent untimestamped lines (exception names etc.) so the server keeps them with the event above.
    function joinContinuationLines(text) {
      const starts = /^\s*(\{|\[?\d{4}-\d{2}-\d{2}[ T]\d{2}:\d{2}:\d{2})/;
      let seen = false;
      return text.split(/\r?\n/).map(line => {
        if (starts.test(line)) { seen = true; return line; }
        return seen && line.trim() ? '    ' + line : line;
      }).join('\n');
    }

    async function analyzeWithBackend(record, rawText, mode) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), 4000);
      try {
        const res = await fetch('/api/analyze', {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', 'X-Client-Id': getClientId() },
          body: JSON.stringify({ logs: joinContinuationLines(rawText), mode: BACKEND_MODES[mode] || 'log', title: record.title }),
          signal: controller.signal
        });
        if (!res.ok) return record;
        const data = await res.json();
        // Nothing found by the server: keep the browser result (healthy, or warnings only).
        return data.causes && data.causes.length ? mergeBackendResult(record, data) : record;
      } catch {
        return record; // Standalone browser mode
      } finally {
        clearTimeout(timer);
      }
    }

    function mergeBackendResult(record, data) {
      const [top, ...others] = data.causes;
      const level = v => String(v).toUpperCase();
      const detected = c => c.detected_by === 'ml' ? 'machine learning (Naive Bayes)' : 'rule matching';
      const describe = c => `${c.category} issue found by ${detected(c)}: ${c.occurrences} occurrence(s) in ${c.services.join(', ')}. Priority score ${c.score}.`;
      // Input without timestamps arrives as one block, so keep the line-by-line evidence from the browser.
      const unstructured = data.services.length === 1 && data.services[0].service === 'stack-trace';
      const severityCounts = { CRITICAL: 0, HIGH: 0, MEDIUM: 0, LOW: 0 };
      data.causes.forEach(c => { severityCounts[level(c.priority)] += 1; });

      return {
        ...record,
        isHealthy: false,
        severity: level(data.severity),
        category: top.cause,
        rootCauseTitle: top.cause,
        rootCauseDesc: describe(top),
        evidence: unstructured && record.evidence.length ? record.evidence : top.evidence,
        timeline: unstructured ? record.timeline : data.timeline.slice(0, 8).map(e => ({
          time: e.ts,
          text: `${e.level} [${e.service}] ${e.msg}`.slice(0, 180),
          isCritical: !/^WARN/.test(e.level)
        })),
        relatedPatterns: others.map(c => ({ category: c.cause, severity: level(c.priority), explanation: describe(c) })),
        suggestions: [...new Set(data.causes.map(c => c.suggested_fix))],
        confidenceNote: `Analyzed by the Java engine using ${detected(top)} (confidence ${Math.round(top.confidence * 100)}%). Verify against live infrastructure metrics before applying production changes.`,
        services: unstructured ? record.services : data.services.map(x => x.service),
        errorLineCount: record.errorLineCount || data.summary.failures,
        severityCounts
      };
    }

    function escapeHtml(str) {
      return String(str ?? '').replace(/[&<>"']/g, ch => ({
        '&': '&amp;',
        '<': '&lt;',
        '>': '&gt;',
        '"': '&quot;',
        "'": '&#39;'
      }[ch]));
    }

    // =========================================================================
    // INITIALIZATION
    // =========================================================================
    (function initTraceIQ() {
      const savedTheme = localStorage.getItem(THEME_KEY) || 'light';
      applyTheme(savedTheme);
      refreshDashboardStatsAndHistory();

      const dropZone = document.getElementById('logDropZone');
      if (dropZone) {
        dropZone.addEventListener('dragover', e => {
          e.preventDefault();
          dropZone.classList.add('border-blue-500');
        });
        dropZone.addEventListener('dragleave', () => {
          dropZone.classList.remove('border-blue-500');
        });
        dropZone.addEventListener('drop', e => {
          e.preventDefault();
          dropZone.classList.remove('border-blue-500');
          const file = e.dataTransfer.files[0];
          if (file) {
            const dt = new DataTransfer();
            dt.items.add(file);
            const input = document.getElementById('logFileInput');
            input.files = dt.files;
            handleLogFileSelect({ target: input });
          }
        });
      }
    })();
