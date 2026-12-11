const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, 'admin-panel.js'), 'utf8').replace(/\r\n/g, '\n');
const permissions = fs.readFileSync(path.join(__dirname, 'admin-permissions.js'), 'utf8');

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
            notificationListenerConfigured: true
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
    vm.runInContext(permissions, context);
    context.window.verificarUsuarioAdminJS = async () => profile;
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

test('Supervisor entra no painel com filas globais sem receber privilégios de administrador', async () => {
    const panel = createPanel();
    panel.profile.role = 'gestor_operacional';
    await panel.onAuth(panel.user);
    assert.equal(panel.elements.get('admin-panel').classList.contains('hidden'), false);
    assert.equal(panel.context.window.userRole, 'gestor_operacional');
    assert.equal(panel.queries(), 1);
    assert.equal(panel.renders(), 1);
    assert.equal(panel.timers.some(timer => timer.delay === 2000), false);

    panel.context.window.db = { collection: name => ({ doc: () => ({ get: async () => ({
        exists: name === 'usuarios_admin', data: () => ({
            ...panel.profile, permissoes: { criarUsuarios: true }, isEquipe: true, isSuperAdmin: true
        })
    }) }) }) };
    const gestor = await panel.context.verificarUsuarioAdminJS(panel.user);
    assert.equal(gestor.isAdmin, false);
    assert.equal(gestor.isSuperAdmin, false);
    assert.equal(gestor.isEquipe, false);
    assert.equal(panel.context.temPermissaoJS(gestor, 'create_users'), false);
    for (const equipe of ['hotelaria', 'logistica']) {
        assert.equal(panel.context.podeVerSolicitacaoJS(gestor, { equipe }), true);
    }
});

function carregarFuncoes(context, ...nomes) {
    for (const nome of nomes) {
        const padrao = new RegExp(`^(?:(?:async )?function ${nome}|window\\.${nome} = (?:async )?function)\\([^\\n]*\\) \\{[\\s\\S]*?^\\};?$`, 'm');
        const trecho = source.match(padrao);
        assert.ok(trecho, nome);
        vm.runInContext(trecho[0], context);
    }
}

test('Supervisor opera em duas filas sem reabrir chamados ou apagar a avaliação', async () => {
    const { context, profile, elements, errors } = createPanel();
    Object.assign(profile, { role: 'gestor_operacional', nome: 'Operador' });
    const docs = {
        um: { equipe: 'logistica', status: 'pendente', usuarioId: 'paciente', avaliada: true, criadoEm: new Date().toISOString() },
        dois: { equipe: 'hotelaria', status: 'pendente', prioridade: 'alta' }
    };
    context.window.db = { collection: nome => {
        assert.equal(nome, 'solicitacoes');
        return { doc: id => ({
            get: async () => ({ exists: true, data: () => ({ ...docs[id] }) }),
            update: async campos => Object.assign(docs[id], campos)
        }) };
    } };
    context.firebase = context.window.firebase = { firestore: {
        FieldValue: { serverTimestamp: Date.now }, Timestamp: { now: Date.now }
    } };
    context.confirm = () => true;
    context.prompt = () => 'Sem necessidade';
    context.fecharSolicitacaoModal = context.recarregarSolicitacoes = () => {};
    elements.set('solucao-descricao', { value: '  Reparo verificado  ' });
    vm.runInContext("let arquivosEvidencias = [{name:'comprovante.pdf', size:256, type:'application/pdf'}];", context);
    context.window.obterEquipes = () => [{ id: 'logistica', slaMinutos: 45 }];
    carregarFuncoes(context, 'alterarStatusSolicitacao', 'confirmarFinalizacao', 'uploadEvidenciasParaFirebase', 'cancelarSolicitacao', 'obterConfiguracaoSLAEquipe');
    vm.runInContext(fs.readFileSync(path.join(__dirname, 'sla-pause-system.js'), 'utf8'), context);

    await context.alterarStatusSolicitacao('um', 'finalizada');
    assert.equal(docs.um.status, 'pendente');
    await context.alterarStatusSolicitacao('um', 'em-andamento');
    assert.equal(docs.um.responsavel, 'Operador');
    await context.pausarSLA('um', 'Aguardando material');
    assert.equal(docs.um.pausaAtiva.usuario, profile.uid);
    await context.retomarSLA('um');
    assert.equal(docs.um.slaEmPausa, false);
    assert.equal(docs.um.historicopauas[0].motivo, 'Aguardando material');
    await context.confirmarFinalizacao('um');
    assert.equal(docs.um.status, 'finalizada');
    assert.equal(docs.um.solucao, 'Reparo verificado');
    assert.equal(docs.um.evidencias[0].nome, 'comprovante.pdf');
    assert.equal(docs.um.metricas.slaMinutos, 45);
    assert.equal(docs.um.avaliada, true);
    assert.equal(docs.um.usuarioId, 'paciente');
    await context.alterarStatusSolicitacao('um', 'em-andamento');
    assert.equal(docs.um.status, 'finalizada');
    await context.cancelarSolicitacao('dois');
    assert.equal(docs.dois.status, 'cancelada');
    assert.equal(docs.dois.motivoCancelamento, 'Sem necessidade');
    assert.equal(docs.dois.prioridade, 'alta');
    assert.deepEqual(errors, []);
});

test('chamadas administrativas diretas do Supervisor são negadas antes de consultar ou escrever', async () => {
    const { context, profile, elements, toasts, errors } = createPanel();
    const { window } = context;
    Object.assign(profile, { role: 'gestor_operacional', permissoes: { criarUsuarios: true } });
    window.userRole = 'super_admin'; // o valor de exibição não autoriza operações
    let acessos = 0;
    window.db = { collection: () => { acessos++; throw Error('Acesso inesperado'); } };
    window.auth.sendPasswordResetEmail = window.auth.createUserWithEmailAndPassword = () => { acessos++; };
    elements.set('usuario-tipo', { value: 'gestor_operacional' });
    carregarFuncoes(context, 'criarNovoUsuario', 'criarUsuarioSeguro', 'salvarUsuarioEditado', 'removerAcompanhante',
        'salvarEdicaoAcompanhante', 'confirmarAlteracaoSenhaAdmin', 'showManageUsersModal', 'carregarUsuarios');
    // Esta função tem uma definição provisória antes da implementação.
    vm.runInContext(between('window.limparDadosTeste = async function()', 'window.verificarEstatisticas ='), context);
    const chamadas = [
        () => window.criarNovoUsuario(), () => window.criarUsuarioSeguro('outro@example.invalid', '', {}, 'usuarios_equipe'),
        () => window.salvarUsuarioEditado('outro', 'usuarios_admin'), () => window.showManageUsersModal(), () => window.carregarUsuarios(),
        () => context.removerAcompanhante('outro', '101'), () => context.salvarEdicaoAcompanhante({ preventDefault() {} }),
        () => window.confirmarAlteracaoSenhaAdmin('outro', 'outro@example.invalid'), () => window.limparDadosTeste()
    ];
    for (const chamada of chamadas) {
        const antes = toasts.length;
        await chamada();
        assert.ok(toasts.slice(antes).some(([, , tipo]) => tipo === 'error'));
    }
    assert.equal(acessos, 0);
    assert.deepEqual(errors, []);
});

test('super admin altera senha pelo serviço autenticado e não anuncia sucesso quando a sessão expira', async () => {
    const { context, elements, toasts, user } = createPanel();
    context.window.db = { collection: () => ({ doc: () => ({ get: async () => ({
        exists: true, data: () => ({ role: 'super_admin', ativo: true })
    }) }) }) };
    context.window.auth.app = { options: { projectId: 'demo-teste' } };
    user.getIdToken = async () => 'ficticio';
    const novaSenha = 'senha-de-teste';
    for (const id of ['nova-senha-admin', 'confirmar-senha-admin']) elements.set(id, { value: novaSenha });
    context.confirm = () => true;
    let fechados = 0;
    context.fecharModalAlterarSenha = () => { fechados++; };
    let ok = false;
    context.fetch = async (url, opts) => {
        assert.equal(url, 'https://southamerica-east1-demo-teste.cloudfunctions.net/alterarSenhaUsuario');
        assert.equal(opts.headers.Authorization, 'Bearer ficticio');
        assert.deepEqual(JSON.parse(opts.body).data, { userId: 'alvo', email: 'alvo@example.invalid', novaSenha });
        return { ok, json: async () => ok ? { result: { alterada: true } } : { error: { status: 'UNAUTHENTICATED' } } };
    };
    carregarFuncoes(context, 'confirmarAlteracaoSenhaAdmin');
    const botao = {};
    for (const sucesso of [false, true]) {
        ok = sucesso;
        await context.window.confirmarAlteracaoSenhaAdmin('alvo', 'alvo@example.invalid', botao);
        assert.equal(botao.disabled, false);
        assert.equal(fechados, sucesso ? 1 : 0);
        assert.equal(toasts.at(-1)[2], sucesso ? 'success' : 'error');
    }
});

test('menu do Supervisor identifica o perfil e permite trocar apenas a senha da sessão', async () => {
    const { context, profile, user, elements, errors } = createPanel();
    profile.role = 'gestor_operacional';
    const ocultos = ['btn-novo-usuario', 'manage-users-btn', 'acompanhantes-btn', 'limpeza-btn', 'dashboard-btn', 'satisfacao-btn', 'metricas-btn'];
    for (const id of [...ocultos, 'relatorios-btn', 'panel-title']) elements.set(id, element());
    context.forceRemoveDebugButtons = () => {};
    carregarFuncoes(context, 'atualizarVisibilidadeBotoes', 'alterarMinhaSenha');
    context.atualizarVisibilidadeBotoes();
    for (const id of ocultos) assert.equal(elements.get(id).style.display, 'none', id);
    assert.equal(elements.get('relatorios-btn').style.display, 'inline-flex');
    assert.match(elements.get('panel-title').textContent, /Supervisor/);
    assert.match(elements.get('user-role-badge').textContent, /Supervisor/);

    const passos = [];
    elements.set('senha-atual', { value: 'anterior-teste' });
    elements.set('nova-senha-propria', { value: 'nova-teste' });
    elements.set('confirmar-nova-senha-propria', { value: 'nova-teste' });
    context.firebase = { auth: { EmailAuthProvider: { credential: (email, senha) => ({ email, senha }) } } };
    user.reauthenticateWithCredential = async credencial => passos.push([user.uid, credencial.email, credencial.senha]);
    user.updatePassword = async senha => passos.push([user.uid, senha]);
    context.fecharModalMinhaSenha = () => {};
    await context.window.alterarMinhaSenha();
    assert.deepEqual(passos, [[user.uid, user.email, 'anterior-teste'], [user.uid, 'nova-teste']]);
    assert.deepEqual(errors, []);
});

test('abrir Criar Usuário pela navegação oferece Supervisor só ao super admin', async () => {
    const { context, profile, elements } = createPanel();
    const html = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
    const select = html.match(/<select id="usuario-tipo"[^>]*>([\s\S]*?)<\/select>/)[1];
    const options = Array.from(select.matchAll(/<option value="([^"]*)"([^>]*)>/g), ([, value, attrs]) => ({
        value, hidden: attrs.includes('hidden'), disabled: attrs.includes('disabled')
    }));
    elements.set('usuario-tipo', { options, value: '' });
    elements.set('modal-novo-usuario', element(true));
    context.window.debugModals = context.window.alterarTipoUsuario = () => {};
    carregarFuncoes(context, 'mostrarSecaoPainel', 'showCreateUserModal');
    profile.permissoes = { criarUsuarios: true };
    for (const role of ['super_admin', 'admin', 'super_admin']) {
        profile.role = role;
        await context.mostrarSecaoPainel('create-user');
        const supervisor = options.find(o => o.value === 'gestor_operacional');
        assert.ok(supervisor);
        assert.equal(supervisor.hidden, role !== 'super_admin');
        assert.equal(supervisor.disabled, role !== 'super_admin');
    }
});

test('somente o super admin ativo no servidor pode criar o perfil Supervisor', async () => {
    const { context, profile, elements } = createPanel();
    const { window } = context;
    let roleServidor = 'admin';
    let contas = 0;
    const gravados = [];
    window.db = { collection: nome => {
        assert.equal(nome, 'usuarios_admin');
        return { doc: uid => ({
            get: async opcoes => {
                assert.equal(opcoes.source, 'server');
                return { exists: true, data: () => ({ role: roleServidor, ativo: true }) };
            },
            set: async dados => gravados.push({ uid, ...dados })
        }) };
    } };
    for (const [id, value] of Object.entries({
        tipo: 'gestor_operacional', nome: 'Supervisor de teste', email: 'novo@example.invalid', senha: 'sintetica', equipe: ''
    })) elements.set(`usuario-${id}`, { value });
    elements.set('form-novo-usuario', element());
    window.alterarTipoUsuario = window.closeCreateUserModal = () => {};
    context.diagnosticarPermissoes = async () => {};
    context.verificarEmailExistente = async () => false;
    window.firebaseConfig = { projectId: 'demo-teste' };
    context.firebase = window.firebase = {
        firestore: { FieldValue: { serverTimestamp: Date.now } },
        initializeApp: () => ({
            auth: () => ({ createUserWithEmailAndPassword: async () => { contas++; return { user: { uid: 'novo' } }; }, signOut: async () => {} }),
            delete: async () => {}
        })
    };
    carregarFuncoes(context, 'criarNovoUsuario');
    profile.permissoes = { criarUsuarios: true };
    await window.criarNovoUsuario();
    assert.equal(contas, 0); // demovido mesmo com super_admin ainda em memória
    roleServidor = 'super_admin';
    await window.criarNovoUsuario();
    assert.equal(contas, 1);
    assert.equal(gravados.length, 1);
    assert.equal(gravados[0].uid, 'novo');
    assert.equal(gravados[0].role, 'gestor_operacional');
    assert.equal(gravados[0].ativo, true);
    assert.equal(window.auth.currentUser.uid, profile.uid);
});

test('super admin atribui Supervisor a uma conta de equipe sem deixar dois vínculos', async () => {
    const { context, elements, errors } = createPanel();
    const dados = { email: 'equipe@example.invalid', nome: 'Operador', ativo: true, equipe: 'logistica' };
    const gravacoes = [];
    let commits = 0;
    context.window.db = {
        collection: colecao => ({ doc: id => ({ colecao, id, get: async () => ({ exists: true, data: () => dados }) }) }),
        batch: () => ({
            set: (ref, perfil) => gravacoes.push([ref.colecao, ref.id, perfil]),
            delete: ref => gravacoes.push([ref.colecao, ref.id]),
            commit: async () => { commits++; }
        })
    };
    context.window.carregarUsuarios = async () => {};
    context.fecharModalEditarUsuario = () => {};
    for (const [campo, value] of Object.entries({
        nome: dados.nome, email: dados.email, 'tipo-acesso': 'admin', role: 'gestor_operacional'
    })) elements.set(`edit-${campo}`, { value });
    carregarFuncoes(context, 'salvarUsuarioEditado');
    await context.window.salvarUsuarioEditado('conta', 'usuarios_equipe');
    assert.equal(commits, 1);
    const [[destino, id, atualizado], origem] = gravacoes;
    assert.equal(destino, 'usuarios_admin');
    assert.equal(id, 'conta');
    assert.equal(atualizado.role, 'gestor_operacional');
    assert.equal(atualizado.equipe, null);
    assert.deepEqual(origem, ['usuarios_equipe', 'conta']);
    assert.deepEqual(errors, []);
});

test('relatório e planilha incluem equipes personalizadas sem promover o Supervisor ou a equipe', async () => {
    const { context, profile, toasts } = createPanel();
    const { window } = context;
    profile.role = window.userRole = 'gestor_operacional';
    let leituras = 0;
    window.db = { collection: nome => {
        assert.equal(nome, 'solicitacoes');
        return { get: async () => {
            leituras++;
            return { docs: ['hotelaria', 'logistica'].map(equipe => ({ id: equipe, data: () => ({
                equipe, descricao: 'Receber <material>'
            }) })) };
        } };
    } };
    let planilha, arquivo;
    context.document.addEventListener = () => {};
    context.document.createElement = () => ({ ...element(), addEventListener() {} });
    context.XLSX = window.XLSX = { utils: {
        book_new: () => ({}), json_to_sheet: itens => { planilha = Array.from(itens, i => i.Equipe); return {}; },
        book_append_sheet() {}
    }, writeFile: (_, nome) => { arquivo = nome; } };
    carregarFuncoes(context, 'mostrarRelatorios', 'gerarRelatorioAdmin', 'gerarRelatorioHTML', 'calcularEstatisticas',
        'gerarListaDetalhada', 'getCorEquipe', 'getCorStatus', 'getTextoStatus', 'getCorPrioridade', 'exportarDados');
    window.mostrarRelatorios();
    await context.gerarRelatorioAdmin();
    await context.exportarDados();
    const relatorio = context.document.body.children.find(el => el.id === 'modal-relatorio').innerHTML;
    assert.match(relatorio, /hotelaria \(1 solicitações\)/);
    assert.match(relatorio, /logistica \(1 solicitações\)/);
    assert.match(relatorio, /Receber &lt;material&gt;/);
    assert.deepEqual(planilha, ['hotelaria', 'logistica']);
    assert.match(arquivo, /\.xlsx$/);
    assert.equal(window.userRole, 'gestor_operacional');
    profile.role = window.userRole = 'equipe';
    window.mostrarRelatorios();
    await context.gerarRelatorioAdmin();
    await context.exportarDados();
    assert.equal(window.userRole, 'equipe');
    assert.equal(leituras, 2);
    assert.equal(toasts.at(-1)[2], 'error');
});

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
