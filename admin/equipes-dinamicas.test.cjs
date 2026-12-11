const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, 'equipes-dinamicas.js'), 'utf8');

function carregarModulo({ docs = {}, role = 'super_admin', falharLeitura = false } = {}) {
    const store = { ...docs };
    const campos = {
        'equipe-nome': { value: '' },
        'equipe-icone': { value: 'users' },
        'equipe-sla': { value: '240' }
    };
    const toasts = [];
    const window = {
        userRole: role,
        usuarioAdmin: { role, uid: 'operador-ficticio', ativo: true, email: 'admin@example.invalid' },
        auth: { currentUser: { uid: 'operador-ficticio', email: 'admin@example.invalid' } },
        showToast: (titulo, mensagem, tipo) => toasts.push([tipo, mensagem]),
        db: {
            collection: () => ({
                get: async () => {
                    if (falharLeitura) {
                        throw Object.assign(new Error('Missing or insufficient permissions.'), { code: 'permission-denied' });
                    }
                    return {
                        forEach: fn => Object.entries(store).forEach(([id, data]) => fn({ id, data: () => data }))
                    };
                },
                doc: id => ({ id })
            }),
            runTransaction: async fn => fn({
                get: async ref => ({ exists: Object.hasOwn(store, ref.id) }),
                set: (ref, data) => { store[ref.id] = data; }
            })
        }
    };
    const context = vm.createContext({
        window,
        document: {
            readyState: 'loading',
            addEventListener() {},
            getElementById: id => campos[id] || null,
            querySelector: () => null
        },
        localStorage: { getItem: () => null, setItem() {} },
        firebase: { firestore: { FieldValue: { serverTimestamp: () => 'ts' } } },
        console: { warn() {}, error() {} }
    });
    vm.runInContext(source, context);
    return { window, store, campos, toasts, context };
}

test('carrega equipes personalizadas, descarta registros invalidos e saneia os dados', async () => {
    const { window } = carregarModulo({ docs: {
        nutricao: { nome: 'Nutrição', icone: 'utensils', slaMinutos: 60, ativo: true },
        manutencao: { nome: 'Outra manutenção', slaMinutos: 15 },
        inativa: { nome: 'Inativa', ativo: false },
        xss: { nome: '<img src=x onerror=alert(1)>', icone: 'javascript:alert(1)', slaMinutos: 99999 }
    } });

    await window.carregarEquipes(true);

    const equipes = window.obterEquipes();
    assert.equal(equipes.map(equipe => equipe.id).sort().join(), 'higienizacao,hotelaria,manutencao,nutricao,xss');
    assert.equal(equipes.find(equipe => equipe.id === 'manutencao').nome, 'Manutenção');
    assert.equal(equipes.find(equipe => equipe.id === 'xss').icone, 'users');

    const sla = window.obterMapaSLAEquipes();
    assert.equal(sla.nutricao, 60);
    assert.equal(sla.xss, 4320);
    assert.equal(sla.manutencao, undefined);
    assert.doesNotMatch(window.gerarOpcoesEquipes('xss'), /<img/);
});

test('cria equipe com identificador sem acentos e recusa nomes repetidos', async () => {
    const { window, store, campos, toasts } = carregarModulo();

    campos['equipe-nome'].value = '  Nutrição <b>& Dietética ';
    campos['equipe-icone'].value = 'utensils';
    campos['equipe-sla'].value = '60';
    await window.criarNovaEquipe();

    assert.equal(store.nutricaobdietetica.nome, 'Nutrição b Dietética');
    assert.equal(store.nutricaobdietetica.slaMinutos, 60);
    assert.equal(window.obterMapaSLAEquipes().nutricaobdietetica, 60);

    campos['equipe-nome'].value = 'nutrição b dietética';
    await window.criarNovaEquipe();
    campos['equipe-nome'].value = 'Manutenção';
    await window.criarNovaEquipe();

    assert.equal(toasts.map(([tipo]) => tipo).join(), 'success,warning,warning');
    assert.equal(Object.keys(store).length, 1);
});

test('usuario sem permissao nao cria equipe', async () => {
    const { window, store, campos, toasts } = carregarModulo({ role: 'equipe' });

    campos['equipe-nome'].value = 'Nutrição';
    await window.criarNovaEquipe();

    assert.equal(Object.keys(store).length, 0);
    assert.match(toasts[0][1], /Acesso negado/);
});

test('Supervisor lê o catálogo mas não abre o cadastro nem cria equipes', async () => {
    const { window, store, campos, toasts, context } = carregarModulo({
        role: 'gestor_operacional', docs: { logistica: { nome: 'Logística', ativo: true } }
    });
    vm.runInContext(fs.readFileSync(path.join(__dirname, 'admin-permissions.js'), 'utf8'), context);
    window.usuarioAdmin.ativo = true;
    window.usuarioAdmin.permissoes = { criarUsuarios: true };
    window.userRole = 'super_admin';
    await window.carregarEquipes(true);
    assert.deepEqual(Object.keys(window.criarMapaEquipesVazio()).sort(), ['higienizacao', 'hotelaria', 'logistica', 'manutencao']);
    campos['equipe-nome'].value = 'Nutrição';
    window.abrirModalNovaEquipe();
    await window.criarNovaEquipe();
    assert.deepEqual(Object.keys(store), ['logistica']);
    assert.equal(toasts.filter(([tipo, mensagem]) => tipo === 'error' && mensagem.includes('Acesso negado')).length, 2);
});

test('falha de leitura no Firestore mantem as equipes padrao', async () => {
    const { window, campos } = carregarModulo({ falharLeitura: true });
    campos['usuario-equipe-status'] = { textContent: '' };

    const equipes = await window.carregarEquipes(true);

    assert.equal(equipes.map(equipe => equipe.id).join(), 'manutencao,higienizacao,hotelaria');
    assert.match(campos['usuario-equipe-status'].textContent, /Não foi possível/);
});

test('cadastro mostra e exige apenas o campo do tipo escolhido e atualiza as equipes', async () => {
    const { window, campos, store, context } = carregarModulo();
    const painel = fs.readFileSync(path.join(__dirname, 'admin-panel.js'), 'utf8');
    const campoOculto = () => {
        const classes = new Set(['hidden']);
        return { style: {}, classList: {
            toggle: (classe, ocultar) => ocultar ? classes.add(classe) : classes.delete(classe),
            contains: classe => classes.has(classe)
        }};
    };
    const tipo = campos['usuario-tipo'] = { value: '' };
    const grupoEquipe = campos['campo-equipe'] = campoOculto();
    const grupoQuarto = campos['campo-quarto'] = campoOculto();
    const equipe = campos['usuario-equipe'] = {
        value: '', options: [{ value: '', outerHTML: '<option value="">Selecione a equipe</option>' }]
    };
    const quarto = campos['usuario-quarto'] = { value: '' };
    context.debugLog = () => {};
    vm.runInContext(painel.slice(painel.indexOf('window.alterarTipoUsuario ='), painel.indexOf('// Função para limpar completamente')), context);

    await window.carregarEquipes(true);
    store.logistica = { nome: 'Logística', ativo: true };
    tipo.value = 'equipe';
    await window.alterarTipoUsuario();
    assert.equal(grupoEquipe.classList.contains('hidden'), false);
    assert.equal(equipe.required, true);
    assert.match(equipe.innerHTML, /value="logistica"/);
    assert.equal(grupoQuarto.classList.contains('hidden'), true);

    equipe.value = 'logistica';
    tipo.value = 'acompanhante';
    await window.alterarTipoUsuario();
    assert.equal(grupoQuarto.classList.contains('hidden'), false);
    assert.equal(quarto.required, true);
    assert.equal(grupoEquipe.classList.contains('hidden'), true);
    assert.equal(equipe.required, false);
    assert.equal(equipe.value, '');

    quarto.value = '101';
    tipo.value = 'admin';
    await window.alterarTipoUsuario();
    assert.equal(grupoEquipe.classList.contains('hidden'), true);
    assert.equal(grupoQuarto.classList.contains('hidden'), true);
    assert.equal(quarto.required, false);
    assert.equal(quarto.value, '');
});

test('exibe solicitacoes de Enfermagem/Nutricao e restringe a conta ao proprio departamento', async () => {
    const id = 'enfermagemnutricao';
    const { window, context } = carregarModulo({ role: 'equipe', docs: {
        [id]: { nome: 'Enfermagem/Nutrição', icone: 'user-md', slaMinutos: 240, ativo: true }
    } });
    await window.carregarEquipes(true);
    const panels = [];
    context.console.log = () => {};
    context.document.querySelector = () => ({ appendChild: panel => panels.push(panel) });
    context.document.createElement = () => ({ setAttribute() {} });
    context.adicionarEventosSolicitacoes = () => {};
    context.iniciarAtualizacaoTempos = () => {};
    context.calcularTempoAtendimento = solicitacao => window.calcularTempoAtendimento(solicitacao);
    window.usuarioAdmin = { role: 'equipe', isEquipe: true, equipe: id, ativo: true };

    const painel = fs.readFileSync(path.join(__dirname, 'admin-panel.js'), 'utf8');
    vm.runInContext(
        painel.slice(painel.indexOf('function escaparTextoSolicitacao('), painel.indexOf('function normalizarStatusSolicitacao(')) +
        painel.slice(painel.indexOf('function renderizarCardsEquipe('), painel.indexOf('// === ATUALIZAÇÃO AUTOMÁTICA DOS CRONÔMETROS ===')),
        context
    );
    vm.runInContext(fs.readFileSync(path.join(__dirname, 'admin-permissions.js'), 'utf8'), context);
    const solicitacoes = ['Resolução de Problemas', 'Assistência direta', 'Orientação sobre procedimentos']
        .map((tipo, i) => ({ id: `teste-${i}`, equipe: id, tipo, descricao: 'Teste', status: 'pendente' }));
    context.renderizarCardsEquipe({ [id]: solicitacoes });
    assert.equal(panels.length, 1);
    assert.match(panels[0].innerHTML, /Enfermagem\/Nutrição/);
    for (const solicitacao of solicitacoes) {
        assert.ok(panels[0].innerHTML.includes(solicitacao.tipo));
        assert.equal(window.podeVerSolicitacaoJS(window.usuarioAdmin, solicitacao), true);
    }
    assert.equal(window.podeVerSolicitacaoJS(window.usuarioAdmin, { equipe: 'nutricao' }), false);
    assert.equal(window.podeVerSolicitacaoJS(window.usuarioAdmin, { equipe: 'hotelaria' }), false);
    assert.equal(window.temPermissaoJS(window.usuarioAdmin, 'create_users'), false);
});
