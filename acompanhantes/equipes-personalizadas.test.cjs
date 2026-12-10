const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const vm = require('node:vm');

const source = fs.readFileSync(path.join(__dirname, 'index.html'), 'utf8');
const opcoes = ['Resolução de Problemas', 'Assistência direta', 'Orientação sobre procedimentos'];
const equipe = {
    id: 'enfermagemnutricao', nome: 'Enfermagem/Nutrição', emoji: '🩺',
    ativo: true, opcoesSolicitacao: opcoes
};

function trecho(inicio, fim) {
    const primeiro = source.indexOf(inicio);
    const ultimo = source.indexOf(fim, primeiro + inicio.length);
    assert.ok(primeiro >= 0 && ultimo > primeiro, `Trecho nao encontrado: ${inicio}`);
    return source.slice(primeiro, ultimo);
}

async function criarPortal(cadastro = equipe) {
    function elemento(tagName) {
        const classes = new Set();
        return {
            tagName, children: [], dataset: {}, style: {},
            get textContent() {
                return this.children.map(filho => typeof filho === 'string' ? filho : filho.textContent).join('');
            },
            set textContent(texto) { this.children = [texto]; },
            classList: {
                contains: classe => classes.has(classe),
                toggle: (classe, adicionar) => adicionar ? classes.add(classe) : classes.delete(classe)
            },
            append(...filhos) {
                filhos.forEach(filho => {
                    if (typeof filho !== 'string') filho.parentElement = this;
                    this.children.push(filho);
                });
            },
            appendChild(filho) { this.append(filho); },
            remove() { this.parentElement.children = this.parentElement.children.filter(item => item !== this); },
            querySelectorAll: function () { return this.children; }
        };
    }
    const campos = {
        'services-grid': elemento(),
        'equipes-status': elemento(),
        'equipes-status-texto': elemento(),
        'equipes-tentar-novamente': elemento()
    };
    const gravacoes = [];
    const toasts = [];
    const listeners = [];
    const user = { uid: 'acompanhante-teste', email: 'acompanhante@example.invalid' };
    const auth = { currentUser: user };
    const snapshot = dados => ({
        forEach: fn => dados.forEach(item => fn({ id: item.id, data: () => item }))
    });
    const context = vm.createContext({
        document: {
            getElementById: id => campos[id] || null,
            createElement: elemento,
            querySelectorAll: () => []
        },
        firebase: {
            auth: () => auth,
            firestore: { FieldValue: { serverTimestamp: () => 'timestamp' } }
        },
        console: { log() {}, warn() {}, error() {} },
        showToast: (...args) => toasts.push(args),
        enviarEmailNovaSolicitacaoEquipe: async () => ({ sent: false, reason: 'emailjs-not-configured' }),
        db: {
            collection: nome => ({
                onSnapshot: (next, error) => {
                    assert.equal(nome, 'equipes');
                    const listener = { next, error, ativo: true };
                    listeners.push(listener);
                    next(snapshot([cadastro]));
                    return () => { listener.ativo = false; };
                },
                get: async () => ({
                    forEach: fn => fn({ id: cadastro.id, data: () => cadastro })
                }),
                doc: () => ({
                    get: async () => ({ exists: true, data: () => ({ nome: 'Teste', quarto: 'TESTE' }) })
                }),
                add: async dados => {
                    if (nome === 'solicitacoes') gravacoes.push(dados);
                    return { id: 'solicitacao-teste' };
                }
            })
        }
    });
    context.window = context;
    vm.runInContext(
        'let equipeSelecionada = null, solicitacaoWizardStep = 1, solicitacaoWizardDados = {};\n' +
        trecho('const EQUIPES_PADRAO_PORTAL', '// Monitorar estado de autenticação') +
        trecho('function abrirSolicitacao(equipe)', '// Função para mostrar toast') +
        trecho('function escaparTextoSolicitacao(valor)', 'function normalizarStatusSolicitacao(status)'),
        context
    );
    context.gerarNumeroSolicitacaoSequencial = async () => 'TESTE-0001';
    await context.carregarEquipesPersonalizadas();
    return {
        context, campos, gravacoes, toasts, auth, listeners,
        emitir(dados) { listeners.filter(item => item.ativo).forEach(item => item.next(snapshot(dados))); },
        preencher(tipo) {
            campos['tipo-personalizada'] = { value: tipo };
            campos['descricao-personalizada'] = { value: 'Detalhes de teste' };
            campos['prioridade-solicitacao'] = { value: 'media' };
            campos['horario-selecionado'] = { value: '09:00' };
            campos['solicitacao-modal'] = { style: {} };
            vm.runInContext(`equipeSelecionada = ${JSON.stringify(cadastro.id)};
                solicitacaoWizardDados = { equipe: equipeSelecionada };`, context);
        },
        confirmar() {
            for (const id of ['tipo-personalizada', 'descricao-personalizada', 'prioridade-solicitacao', 'horario-selecionado']) {
                delete campos[id];
            }
        }
    };
}

test('atualiza cards de equipes criadas durante a sessao sem recarregar ou duplicar', async () => {
    const portal = await criarPortal();
    const grid = portal.campos['services-grid'];
    portal.emitir([]);
    assert.equal(grid.children.length, 0);
    portal.emitir([equipe]);
    portal.emitir([equipe]);
    assert.equal(grid.children.length, 1);
    assert.equal(grid.children[0].children[1].textContent, 'Enfermagem/Nutrição');
    let selecionada;
    portal.context.abrirSolicitacao = id => { selecionada = id; };
    grid.children[0].onclick();
    assert.equal(selecionada, equipe.id);
    portal.emitir([{ ...equipe, ativo: false }]);
    assert.equal(grid.children.length, 0);
});

test('preserva o nome e oferece quebra apenas após a barra no título e na descrição', async () => {
    const portal = await criarPortal();
    const [, titulo, descricao] = portal.campos['services-grid'].children[0].children;
    for (const campo of [titulo, descricao]) {
        const nome = campo.children.at(-1);
        assert.equal(nome.textContent, equipe.nome);
        const comQuebras = nome.children.map(no => no.tagName === 'wbr' ? '|' : no).join('');
        assert.equal(comQuebras, 'Enfermagem/|Nutrição');
    }
});

test('erro de consulta fica visivel e nova tentativa substitui o listener anterior', async () => {
    const portal = await criarPortal();
    const anterior = portal.listeners[0];
    anterior.error({ code: 'permission-denied' });
    assert.equal(portal.campos['equipes-status'].classList.contains('hidden'), false);
    assert.match(portal.campos['equipes-status-texto'].textContent, /Não foi possível/);
    assert.equal(portal.campos['equipes-tentar-novamente'].classList.contains('hidden'), false);
    portal.context.carregarEquipesPersonalizadas();
    assert.equal(portal.listeners.filter(item => item.ativo).length, 1);
    assert.equal(portal.campos['equipes-status'].classList.contains('hidden'), true);
    anterior.next({ forEach() {} });
    assert.equal(portal.campos['services-grid'].children.length, 1);
    portal.context.pararListenerEquipesPersonalizadas();
    assert.equal(portal.listeners.filter(item => item.ativo).length, 0);
});

test('snapshot de uma sessao encerrada nao altera o catalogo', async () => {
    const portal = await criarPortal();
    portal.auth.currentUser = null;
    portal.emitir([]);
    assert.equal(portal.campos['services-grid'].children.length, 1);
    portal.context.carregarEquipesPersonalizadas();
    assert.equal(portal.listeners.filter(item => item.ativo).length, 0);
});

test('as tres opcoes obrigatorias sobrevivem a confirmacao e sao enviadas com a equipe correta', async () => {
    const portal = await criarPortal();
    const { context } = portal;
    const html = context.gerarFormularioDetalhesSolicitacao(equipe.id);
    assert.match(html, /<select id="tipo-personalizada"[^>]*required/);
    const seletorTipo = html.match(/<select id="tipo-personalizada"[^>]*>([\s\S]*?)<\/select>/)[1];
    assert.equal((seletorTipo.match(/<option value="[^"]+"/g) || []).length, 3);
    for (const opcao of opcoes) {
        assert.ok(html.includes(`>${opcao}</option>`));
        portal.preencher(opcao);
        assert.equal(context.validarESalvarPassoDetalhes(), true);
        assert.ok(context.montarResumoConfirmacaoSolicitacao().includes(opcao));
        assert.ok(context.gerarFormularioDetalhesSolicitacao(equipe.id).includes(`value="${opcao}" selected`));
        portal.confirmar();
        await context.enviarSolicitacao();
        const gravada = portal.gravacoes.at(-1);
        assert.equal(gravada.tipo, opcao);
        assert.equal(gravada.equipe, equipe.id);
        assert.equal(gravada.tipoServico, equipe.id);
        assert.equal(gravada.descricao, 'Detalhes de teste');
        assert.equal(gravada.usuarioId, 'acompanhante-teste');
    }
    assert.equal(portal.gravacoes.length, 3);
});

test('recusa opcao vazia ou adulterada tanto ao avancar quanto ao enviar', async () => {
    const portal = await criarPortal();
    for (const tipo of ['', 'opcao-inexistente']) {
        portal.preencher(tipo);
        assert.equal(portal.context.validarESalvarPassoDetalhes(), false);
        await portal.context.enviarSolicitacao();
        assert.equal(portal.gravacoes.length, 0);
    }
    assert.equal(portal.toasts.length, 4);
    assert.ok(portal.toasts.every(([, , tipo]) => tipo === 'error'));
});

test('equipes personalizadas sem opcoes continuam enviando tipo geral', async () => {
    const portal = await criarPortal({ id: 'recepcao', nome: 'Recepção', ativo: true });
    portal.preencher('');
    assert.doesNotMatch(portal.context.gerarFormularioDetalhesSolicitacao('recepcao'), /id="tipo-personalizada"/);
    assert.equal(portal.context.validarESalvarPassoDetalhes(), true);
    portal.confirmar();
    await portal.context.enviarSolicitacao();
    assert.equal(portal.gravacoes[0].tipo, 'geral');
});

test('escapa as opcoes do cadastro no formulario e no resumo', async () => {
    const opcao = '<img src=x onerror=alert(1)> & "teste"';
    const portal = await criarPortal({ ...equipe, opcoesSolicitacao: [opcao] });
    portal.preencher(opcao);
    assert.equal(portal.context.validarESalvarPassoDetalhes(), true);
    for (const html of [
        portal.context.gerarFormularioDetalhesSolicitacao(equipe.id),
        portal.context.montarResumoConfirmacaoSolicitacao()
    ]) {
        assert.doesNotMatch(html, /<img/);
        assert.match(html, /&lt;img/);
    }
});

test('envio offline preserva tipo escolhido na etapa de confirmacao', async () => {
    const portal = await criarPortal();
    portal.preencher(opcoes[1]);
    assert.equal(portal.context.validarESalvarPassoDetalhes(), true);
    portal.confirmar();
    portal.context.navigator = { onLine: false };
    portal.context.yunaPersistence = {
        addPendingAction: async acao => portal.gravacoes.push(acao)
    };
    const offline = fs.readFileSync(path.join(__dirname, 'pwa-offline-sync.js'), 'utf8');
    vm.runInContext(offline.slice(0, offline.indexOf('// Instância global')), portal.context);
    const sync = vm.runInContext('new YunaOfflineSync()', portal.context);
    sync.showOfflineNotification = () => {};
    await sync.captureAndQueueSolicitacao();
    assert.equal(portal.gravacoes.length, 1);
    assert.equal(portal.gravacoes[0].type, 'create_solicitacao');
    assert.equal(portal.gravacoes[0].data.tipo, opcoes[1]);
    assert.equal(portal.gravacoes[0].data.equipe, equipe.id);
});

test('envio offline sem armazenamento informa erro e nao fecha o formulario', async () => {
    const portal = await criarPortal();
    portal.preencher(opcoes[0]);
    assert.equal(portal.context.validarESalvarPassoDetalhes(), true);
    portal.confirmar();
    portal.context.navigator = { onLine: false };
    const offline = fs.readFileSync(path.join(__dirname, 'pwa-offline-sync.js'), 'utf8');
    vm.runInContext(offline.slice(0, offline.indexOf('// Instância global')), portal.context);
    const sync = vm.runInContext('new YunaOfflineSync()', portal.context);
    sync.showOfflineNotification = () => assert.fail('Nao pode informar sucesso sem persistencia');
    portal.context.fecharModal = () => assert.fail('Nao pode descartar o formulario');
    await sync.captureAndQueueSolicitacao();
    assert.equal(portal.gravacoes.length, 0);
    assert.equal(portal.toasts.at(-1)[2], 'error');
});
