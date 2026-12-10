const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, 'admin-panel.js'), 'utf8').replace(/\r\n/g, '\n');

test('cadastro verifica também e-mails de administradores sem confundir falha de leitura com disponibilidade', async () => {
    const window = {
        userRole: 'super_admin',
        db: { collection: nome => ({ where: (campo, operador, valor) => ({
            get: async () => {
                if (nome === 'usuarios_admin' && window.userRole === 'equipe') throw Error('Acesso negado');
                if (valor === 'offline@example.invalid') throw Error('Offline');
                const existe = nome === 'usuarios_admin' && valor === 'admin@example.invalid';
                return { docs: existe ? [{ id: 'admin' }] : [], empty: !existe };
            }
        }) }) }
    };
    const context = vm.createContext({ window });
    const definicoes = source.match(/^async function verificarEmailExistente\([^\n]*\n[\s\S]*?^}/gm);
    vm.runInContext(definicoes.join('\n'), context);
    const verificar = context.verificarEmailExistente;
    assert.equal(await verificar('admin@example.invalid'), true);
    assert.equal(await verificar('admin@example.invalid', 'admin'), false);
    await assert.rejects(verificar('offline@example.invalid'), /Offline/);

    window.userRole = 'equipe';
    assert.equal(await verificar('livre@example.invalid'), false);
});

function between(start, end, from = 0) {
    const first = source.indexOf(start, from);
    const last = source.indexOf(end, first + start.length);
    assert.ok(first >= 0 && last > first, `Trecho nao encontrado: ${start}`);
    return source.slice(first, last);
}

function element(hidden = false) {
    const classes = new Set(hidden ? ['hidden'] : []);
    return {
        style: {},
        children: [],
        classList: {
            add: value => classes.add(value),
            remove: value => classes.delete(value),
            contains: value => classes.has(value)
        },
        appendChild(child) { this.children.push(child); },
        remove() { this.removed = true; },
        reset() {}
    };
}

function createPanel() {
    const user = {
        uid: 'synthetic-admin',
        email: 'admin@example.invalid',
        async getIdTokenResult() { return { claims: {} }; }
    };
    const profile = { uid: user.uid, email: user.email, role: 'super_admin', ativo: true };
    const elements = new Map([
        ['auth-section', element()],
        ['admin-panel', element(true)],
        ['relatorios-section', element(true)],
        ['user-role-badge', element()],
        ['login-form', element()],
        ['login-email', { value: user.email }],
        ['login-password', { value: 'synthetic-password' }]
    ]);
    const grid = element(true);
    const timers = [];
    const toasts = [];
    const errors = [];
    const storage = new Map();
    let queries = 0;
    let renders = 0;
    let queryError;
    const snapshot = { size: 0, empty: true, metadata: {}, forEach() {} };
    const db = {
        app: { options: { projectId: 'demo-login' } },
        collection(name) {
            assert.equal(name, 'solicitacoes');
            return { async get() {
                queries++;
                if (queryError) throw queryError;
                return snapshot;
            } };
        }
    };
    const noop = () => {};
    const context = vm.createContext({
        window: {
            auth: { currentUser: user },
            db,
            usuarioAdmin: profile,
            notificationListenerConfigured: true,
            verificarUsuarioAdminJS: async () => profile
        },
        document: {
            body: element(),
            getElementById: id => elements.get(id) || null,
            querySelector: selector => selector === '.teams-grid' ? grid : null,
            querySelectorAll: () => [],
            createElement: () => element()
        },
        localStorage: {
            getItem: key => storage.get(key) ?? null,
            setItem: (key, value) => storage.set(key, value),
            removeItem: key => storage.delete(key),
            clear: () => storage.clear()
        },
        console: { log: noop, warn: noop, error: (...args) => errors.push(args) },
        setTimeout: (callback, delay) => { timers.push({ callback, delay }); return timers.length; },
        clearTimeout: noop,
        clearInterval: noop,
        debugLog: noop,
        showToast: (...args) => toasts.push(args),
        mostrarIndicadorCarregamento: noop,
        ocultarIndicadorCarregamento: noop,
        mostrarInterfaceVazia: noop,
        atualizarMetricasPainel: noop,
        configurarListenerNotificacoes: noop,
        enriquecerSolicitacoesComDados: async equipes => equipes,
        renderizarCardsEquipe: () => renders++,
        initializeSessionTimeout: noop,
        atualizarVisibilidadeBotoes: noop,
        configurarEventosBotoes: noop,
        forcarVisibilidadeBotaoMinhaSenha: noop,
        carregarDadosOffline: () => assert.fail('Dados offline nao esperados'),
        sistemaInicializado: false,
        logoutEmAndamento: false
    });
    vm.runInContext(
        'let carregandoSolicitacoes = false;\n' +
        between('function escaparTextoSolicitacao(', '// Função para recarregar com debounce') +
        between('window.handleLogin = async function(event)', 'window.carregarSolicitacoesAgrupadas ='),
        context
    );
    const authStart = source.indexOf('unsubscribeAuthListener = window.auth.onAuthStateChanged(');
    const authCallback = between('async function(user) {', '\n        });\n    }', authStart);
    const onAuth = vm.runInContext(`(${authCallback}})`, context);
    const cleanupStart = source.lastIndexOf('function limparListenersAtivos()', source.indexOf('// === LIMPEZA IMEDIATA'));
    vm.runInContext(between('function limparListenersAtivos()', '// === LIMPEZA IMEDIATA', cleanupStart), context);
    return {
        context, user, profile, elements, timers, toasts, errors, onAuth, db,
        queries: () => queries,
        renders: () => renders,
        failQuery: error => { queryError = error; },
        login: () => context.window.handleLogin({ preventDefault() {} }),
        assertUnlocked() {
            assert.equal(Boolean(context.window.carregandoSolicitacoes), false);
            assert.equal(vm.runInContext('carregandoSolicitacoes', context), false);
        }
    };
}

test('libera as duas travas apos carregar e permite nova consulta', async () => {
    const panel = createPanel();
    const loader = element();
    panel.context.window._mainLoader = loader;
    await panel.context.carregarSolicitacoes();
    panel.assertUnlocked();
    assert.equal(loader.removed, true);
    await panel.context.carregarSolicitacoes();
    assert.equal(panel.queries(), 2);
    assert.equal(panel.renders(), 2);
    panel.assertUnlocked();
});

test('falha de consulta libera o carregamento e permite a tentativa automatica', async () => {
    const panel = createPanel();
    panel.failQuery(Object.assign(Error('synthetic unavailable'), { code: 'unavailable' }));
    await panel.context.carregarSolicitacoes();
    panel.assertUnlocked();
    assert.ok(panel.toasts.some(([, message]) => message.includes('Tentando novamente')));
    panel.failQuery(null);
    const retry = panel.timers.find(timer => timer.delay === 3000);
    assert.ok(retry);
    await retry.callback();
    assert.equal(panel.queries(), 2);
    assert.equal(panel.renders(), 1);
    panel.assertUnlocked();
});

test('Firestore indisponivel nao deixa trava ativa antes da proxima tentativa', async () => {
    const panel = createPanel();
    panel.context.window.db = null;
    await panel.context.carregarSolicitacoes();
    panel.assertUnlocked();
    panel.context.window.db = panel.db;
    await panel.context.carregarSolicitacoes();
    assert.equal(panel.queries(), 1);
});

for (const timing of ['before', 'after']) {
    test(`login abre painel sem loader residual quando o listener termina ${timing} do signIn`, async () => {
        const panel = createPanel();
        panel.context.window.auth.signInWithEmailAndPassword = async () => {
            if (timing === 'before') await panel.onAuth(panel.user);
            return { user: panel.user };
        };
        await panel.login();
        if (timing === 'after') await panel.onAuth(panel.user);
        assert.equal(panel.queries(), 1);
        assert.equal(panel.renders(), 1);
        assert.equal(panel.context.window._mainLoader, null);
        assert.equal(panel.elements.get('admin-panel').classList.contains('hidden'), false);
        panel.assertUnlocked();
    });
}

test('login, logout e novo login carregam o painel sem atualizar a pagina', async () => {
    const panel = createPanel();
    panel.context.window.auth.signInWithEmailAndPassword = async () => {
        panel.context.window.auth.currentUser = panel.user;
        await panel.onAuth(panel.user);
        return { user: panel.user };
    };
    await panel.login();
    panel.context.window.auth.currentUser = null;
    await panel.onAuth(null);
    panel.context.limparListenersAtivos();
    panel.context.window.tentativaRecarga = true;
    panel.context.limparListenersAtivos();
    assert.equal(panel.context.window.tentativaRecarga, false);
    await panel.login();
    assert.equal(panel.queries(), 2);
    assert.equal(panel.renders(), 2);
    assert.equal(panel.context.window._mainLoader, null);
    panel.assertUnlocked();
});

test('erro de autenticacao remove o loader e informa a falha', async () => {
    const panel = createPanel();
    panel.context.window.auth.signInWithEmailAndPassword = async () => {
        throw Object.assign(Error('synthetic failure'), { code: 'auth/wrong-password' });
    };
    await panel.login();
    assert.equal(panel.queries(), 0);
    assert.equal(panel.context.window._mainLoader, null);
    assert.ok(panel.toasts.some(([, message]) => message.includes('incorretos')));
});

test('falha na verificacao das permissoes encerra o loader com erro explicito', async () => {
    const panel = createPanel();
    const loader = element();
    panel.context.window._mainLoader = loader;
    panel.context.window.verificarUsuarioAdminJS = async () => { throw Error('synthetic permission lookup failure'); };
    await panel.onAuth(panel.user);
    assert.equal(loader.removed, true);
    assert.equal(panel.queries(), 0);
    assert.ok(panel.toasts.some(([, message]) => message.includes('Não foi possível carregar o painel')));
});

test('versao publicada nao redireciona nem limpa caches ao abrir o painel', () => {
    const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
    let version = html.match(/<meta name="cache-version" content="([^"]+)"/)[1];
    const expected = html.indexOf('const EXPECTED');
    const start = html.lastIndexOf('<script>', expected) + '<script>'.length;
    const script = html.slice(start, html.indexOf('</script>', expected));
    const storage = new Map();
    const context = vm.createContext({
        document: { querySelector: () => ({
            getAttribute: () => version,
            setAttribute: (_, value) => { version = value; }
        }) },
        sessionStorage: {
            getItem: key => storage.get(key) ?? null,
            setItem: (key, value) => storage.set(key, value),
            removeItem: key => storage.delete(key)
        },
        navigator: { serviceWorker: {
            getRegistrations: () => assert.fail('Nao deve desregistrar os service workers')
        } },
        window: { location: {
            href: 'https://example.invalid/admin/',
            replace: () => assert.fail('Nao deve recarregar a pagina')
        } },
        URL,
        console: { warn: error => { throw error; } }
    });
    for (let i = 0; i < 3; i++) vm.runInContext(script, context);
});
