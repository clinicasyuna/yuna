/**
 * EQUIPES DINÂMICAS
 * Registro de equipes (padrão + criadas no painel) e modal "Criar Equipe".
 * As equipes personalizadas ficam na coleção Firestore `equipes`.
 * Deve ser carregado depois de admin-panel.js e admin-permissions.js.
 */
(function () {
    'use strict';

    const COLECAO = 'equipes';
    const CACHE_KEY = 'yuna_equipes_custom_v1';
    const CACHE_TTL_MS = 5 * 60 * 1000;
    const RETRY_APOS_FALHA_MS = 60 * 1000;
    const SLA_PADRAO_MIN = 240;
    const SLA_MIN = 15;
    const SLA_MAX = 4320;
    const NOME_MAX = 40;
    const SELECTS_EQUIPES = ['departamento', 'filtro-equipe', 'usuario-equipe', 'edit-user-dept'];

    const EQUIPES_PADRAO = [
        { id: 'manutencao', nome: 'Manutenção', icone: 'tools', emoji: '🔧', slaMinutos: 240, padrao: true },
        { id: 'higienizacao', nome: 'Higienização', icone: 'broom', emoji: '🧽', slaMinutos: 120, padrao: true },
        { id: 'hotelaria', nome: 'Hotelaria', icone: 'bed', emoji: '🏨', slaMinutos: 180, padrao: true }
    ];

    // Ícones permitidos (Font Awesome) e o emoji usado nos selects
    const ICONES = {
        'users': { emoji: '👥', rotulo: 'Equipe geral' },
        'utensils': { emoji: '🍽️', rotulo: 'Nutrição / Alimentação' },
        'concierge-bell': { emoji: '🛎️', rotulo: 'Recepção / Concierge' },
        'truck': { emoji: '🚚', rotulo: 'Logística / Transporte' },
        'laptop-medical': { emoji: '💻', rotulo: 'TI / Sistemas' },
        'user-md': { emoji: '🩺', rotulo: 'Enfermagem / Saúde' },
        'shield-alt': { emoji: '🛡️', rotulo: 'Segurança' },
        'wrench': { emoji: '🔩', rotulo: 'Serviços técnicos' },
        'spray-can': { emoji: '🧴', rotulo: 'Limpeza especial' },
        'clipboard-list': { emoji: '📋', rotulo: 'Administrativo' }
    };

    let equipesCustom = [];
    let ultimaCarga = 0;
    let carregando = null;

    function idsPadrao() {
        return EQUIPES_PADRAO.map(e => e.id);
    }

    function escapeHtml(texto) {
        return String(texto)
            .replace(/&/g, '&amp;')
            .replace(/</g, '&lt;')
            .replace(/>/g, '&gt;')
            .replace(/"/g, '&quot;')
            .replace(/'/g, '&#39;');
    }

    function limparNome(nome) {
        return String(nome == null ? '' : nome)
            .replace(/[<>"'`&\\]/g, '')
            .replace(/\s+/g, ' ')
            .trim()
            .slice(0, NOME_MAX);
    }

    function gerarSlug(nome) {
        return String(nome)
            .normalize('NFD')
            .replace(/[\u0300-\u036f]/g, '')
            .toLowerCase()
            .replace(/[^a-z0-9]/g, '')
            .slice(0, 30);
    }

    function limitarSLA(valor) {
        const n = parseInt(valor, 10);
        if (!Number.isFinite(n)) return SLA_PADRAO_MIN;
        return Math.min(SLA_MAX, Math.max(SLA_MIN, n));
    }

    // Valida e normaliza uma equipe vinda do Firestore ou do cache local
    function normalizarEquipe(id, dados) {
        if (!dados || typeof id !== 'string' || !/^[a-z0-9]{2,30}$/.test(id)) return null;
        if (idsPadrao().includes(id)) return null;
        if (dados.ativo === false) return null;

        const nome = limparNome(dados.nome);
        if (!nome) return null;

        const icone = Object.prototype.hasOwnProperty.call(ICONES, dados.icone) ? dados.icone : 'users';
        return {
            id,
            nome,
            icone,
            emoji: ICONES[icone].emoji,
            slaMinutos: limitarSLA(dados.slaMinutos),
            padrao: false
        };
    }

    function lerCache() {
        try {
            const bruto = localStorage.getItem(CACHE_KEY);
            if (!bruto) return;
            const lista = JSON.parse(bruto);
            if (!Array.isArray(lista)) return;
            equipesCustom = lista.map(e => normalizarEquipe(e && e.id, e)).filter(Boolean);
        } catch (e) {
            equipesCustom = [];
        }
    }

    function salvarCache() {
        try {
            localStorage.setItem(CACHE_KEY, JSON.stringify(equipesCustom));
        } catch (e) {
            // cache é opcional
        }
    }

    function obterEquipes() {
        return EQUIPES_PADRAO.concat(equipesCustom);
    }

    function obterNomesEquipes(comEmoji) {
        const mapa = {};
        obterEquipes().forEach(e => {
            mapa[e.id] = comEmoji ? `${e.emoji} ${e.nome}` : e.nome;
        });
        return mapa;
    }

    function obterIconesEquipes() {
        const mapa = {};
        obterEquipes().forEach(e => { mapa[e.id] = e.icone; });
        return mapa;
    }

    function obterEmojiEquipe(id) {
        const equipe = obterEquipes().find(e => e.id === id);
        return equipe ? equipe.emoji : '⚙️';
    }

    // SLA somente das equipes criadas no painel (as padrão já têm SLA no código)
    function obterMapaSLAEquipes() {
        const mapa = {};
        equipesCustom.forEach(e => { mapa[e.id] = e.slaMinutos; });
        return mapa;
    }

    function criarMapaEquipesVazio() {
        const mapa = {};
        obterEquipes().forEach(e => { mapa[e.id] = []; });
        return mapa;
    }

    function gerarOpcoesEquipes(selecionada) {
        return obterEquipes().map(e => {
            const sel = e.id === selecionada ? ' selected' : '';
            return `<option value="${escapeHtml(e.id)}"${sel}>${escapeHtml(e.emoji)} ${escapeHtml(e.nome)}</option>`;
        }).join('');
    }

    function popularSelectsEquipes() {
        SELECTS_EQUIPES.forEach(idSelect => {
            const select = document.getElementById(idSelect);
            if (!select) return;

            const valorAtual = select.value;
            const primeira = select.options[0];
            const manterPrimeira = primeira && (primeira.value === '' || primeira.value === 'todas');
            const cabecalho = manterPrimeira ? primeira.outerHTML : '';

            select.innerHTML = cabecalho + gerarOpcoesEquipes(null);

            if (valorAtual && Array.from(select.options).some(o => o.value === valorAtual)) {
                select.value = valorAtual;
            }
        });
    }

    function carregarEquipes(forcar) {
        sincronizarBotao();
        if (!forcar && ultimaCarga && Date.now() - ultimaCarga < CACHE_TTL_MS) {
            return Promise.resolve(obterEquipes());
        }
        if (carregando) return carregando;
        const status = document.getElementById('usuario-equipe-status');
        const aviso = 'Não foi possível atualizar as equipes. A lista pode estar incompleta. Selecione novamente o tipo Usuário de Equipe para tentar de novo.';
        if (!window.db) {
            if (status) status.textContent = aviso;
            return Promise.resolve(obterEquipes());
        }

        if (status) status.textContent = 'Atualizando equipes…';
        carregando = (async () => {
            try {
                const snapshot = await window.db.collection(COLECAO).get({ source: 'server' });
                const lista = [];
                snapshot.forEach(doc => {
                    const equipe = normalizarEquipe(doc.id, doc.data());
                    if (equipe) lista.push(equipe);
                });
                lista.sort((a, b) => a.nome.localeCompare(b.nome, 'pt-BR'));
                equipesCustom = lista;
                ultimaCarga = Date.now();
                salvarCache();
                popularSelectsEquipes();
                if (status) status.textContent = '';
            } catch (erro) {
                // Sem permissão (regras não publicadas) ou offline: segue com padrão + cache
                console.warn('[EQUIPES] Não foi possível carregar equipes personalizadas:', erro && erro.message);
                if (status) status.textContent = aviso;
                ultimaCarga = Date.now() - CACHE_TTL_MS + RETRY_APOS_FALHA_MS;
            } finally {
                carregando = null;
            }
            return obterEquipes();
        })();

        return carregando;
    }

    function avisar(titulo, mensagem, tipo) {
        if (typeof window.showToast === 'function') {
            window.showToast(titulo, mensagem, tipo);
        } else {
            alert(`${titulo}: ${mensagem}`);
        }
    }

    function obterUsuarioAdmin() {
        try {
            return window.usuarioAdmin || JSON.parse(localStorage.getItem('usuarioAdmin') || '{}');
        } catch (e) {
            return {};
        }
    }

    function podeCriarEquipes() {
        const usuario = obterUsuarioAdmin();
        const role = window.userRole || usuario.role;
        if (role === 'super_admin') return true;
        return typeof window.temPermissaoJS === 'function' && window.temPermissaoJS(usuario, 'create_users') === true;
    }

    function preencherIcones() {
        const select = document.getElementById('equipe-icone');
        if (!select || select.options.length) return;
        select.innerHTML = Object.keys(ICONES).map(chave =>
            `<option value="${chave}">${ICONES[chave].emoji} ${escapeHtml(ICONES[chave].rotulo)}</option>`
        ).join('');
    }

    function abrirModalNovaEquipe() {
        if (!podeCriarEquipes()) {
            avisar('Erro', 'Acesso negado. Sem permissão para criar equipes.', 'error');
            return;
        }

        const modal = document.getElementById('modal-nova-equipe');
        if (!modal) {
            avisar('Erro', 'Modal de criação de equipe não encontrado.', 'error');
            return;
        }

        if (modal.parentElement !== document.body) {
            document.body.appendChild(modal);
        }

        preencherIcones();
        const form = document.getElementById('form-nova-equipe');
        if (form) form.reset();

        modal.classList.remove('hidden');
        Object.assign(modal.style, {
            display: 'flex',
            position: 'fixed',
            top: '0',
            left: '0',
            width: '100vw',
            height: '100vh',
            zIndex: '999999',
            visibility: 'visible',
            opacity: '1',
            alignItems: 'center',
            justifyContent: 'center'
        });

        setTimeout(() => {
            const campo = document.getElementById('equipe-nome');
            if (campo) campo.focus();
        }, 200);
    }

    function fecharModalNovaEquipe() {
        const modal = document.getElementById('modal-nova-equipe');
        if (!modal) return;
        modal.classList.add('hidden');
        modal.style.display = 'none';
    }

    async function criarNovaEquipe() {
        if (!podeCriarEquipes()) {
            avisar('Erro', 'Acesso negado. Sem permissão para criar equipes.', 'error');
            return;
        }
        if (!window.db) {
            avisar('Erro', 'Banco de dados indisponível. Recarregue a página.', 'error');
            return;
        }

        const nome = limparNome(document.getElementById('equipe-nome')?.value);
        const iconeEscolhido = document.getElementById('equipe-icone')?.value;
        const icone = Object.prototype.hasOwnProperty.call(ICONES, iconeEscolhido) ? iconeEscolhido : 'users';
        const sla = limitarSLA(document.getElementById('equipe-sla')?.value);

        if (nome.length < 2) {
            avisar('Atenção', 'Informe o nome da equipe (mínimo 2 caracteres).', 'warning');
            return;
        }

        const id = gerarSlug(nome);
        if (id.length < 2) {
            avisar('Atenção', 'O nome precisa ter ao menos 2 letras ou números.', 'warning');
            return;
        }
        if (idsPadrao().includes(id)) {
            avisar('Atenção', 'Já existe uma equipe padrão com esse nome.', 'warning');
            return;
        }

        const btnSubmit = document.querySelector('#form-nova-equipe button[type="submit"]');
        const textoOriginal = btnSubmit ? btnSubmit.textContent : '';
        if (btnSubmit) {
            btnSubmit.disabled = true;
            btnSubmit.textContent = 'Criando...';
        }

        try {
            const usuarioAtual = window.auth && window.auth.currentUser;
            const ref = window.db.collection(COLECAO).doc(id);

            await window.db.runTransaction(async (tx) => {
                const atual = await tx.get(ref);
                if (atual.exists) {
                    const erro = new Error('equipe-duplicada');
                    erro.codigo = 'equipe-duplicada';
                    throw erro;
                }
                tx.set(ref, {
                    id,
                    nome,
                    icone,
                    emoji: ICONES[icone].emoji,
                    slaMinutos: sla,
                    ativo: true,
                    criadoEm: firebase.firestore.FieldValue.serverTimestamp(),
                    criadoPor: usuarioAtual ? (usuarioAtual.email || usuarioAtual.uid) : null
                });
            });

            fecharModalNovaEquipe();
            await carregarEquipes(true);
            avisar('Sucesso', `Equipe "${nome}" criada com sucesso!`, 'success');
        } catch (erro) {
            if (erro && erro.codigo === 'equipe-duplicada') {
                avisar('Atenção', 'Já existe uma equipe com esse nome.', 'warning');
            } else if (erro && erro.code === 'permission-denied') {
                avisar('Erro', 'Sem permissão no Firestore para criar equipes. Publique as regras atualizadas.', 'error');
            } else {
                console.error('[EQUIPES] Erro ao criar equipe:', erro);
                avisar('Erro', 'Não foi possível criar a equipe. Tente novamente.', 'error');
            }
        } finally {
            if (btnSubmit) {
                btnSubmit.disabled = false;
                btnSubmit.textContent = textoOriginal;
            }
        }
    }

    // O botão acompanha a visibilidade de "Criar Usuário" (controlada por vários pontos do admin-panel.js)
    function sincronizarBotao() {
        const origem = document.getElementById('btn-novo-usuario');
        const botao = document.getElementById('btn-nova-equipe');
        if (!origem || !botao) return;

        const origemVisivel = !origem.classList.contains('btn-hide') && origem.style.display !== 'none';
        const mostrar = origemVisivel && podeCriarEquipes();

        botao.classList.toggle('btn-hide', !mostrar);
        botao.style.display = mostrar ? (origem.style.display || '') : 'none';
    }

    function iniciarInterface() {
        const botao = document.getElementById('btn-nova-equipe');
        const origem = document.getElementById('btn-novo-usuario');
        const modal = document.getElementById('modal-nova-equipe');

        if (botao) {
            botao.addEventListener('click', function (e) {
                e.preventDefault();
                abrirModalNovaEquipe();
            });
        }

        if (modal) {
            const form = document.getElementById('form-nova-equipe');
            if (form) {
                form.addEventListener('submit', function (e) {
                    e.preventDefault();
                    criarNovaEquipe();
                });
            }
            const cancelar = document.getElementById('btn-cancelar-nova-equipe');
            if (cancelar) cancelar.addEventListener('click', fecharModalNovaEquipe);
            modal.addEventListener('click', function (e) {
                if (e.target === modal) fecharModalNovaEquipe();
            });
        }

        if (origem && typeof MutationObserver === 'function') {
            new MutationObserver(sincronizarBotao).observe(origem, { attributes: true, attributeFilter: ['class', 'style'] });
        }
        sincronizarBotao();

        popularSelectsEquipes();
        observarLogin(40);
    }

    // window.auth é criado de forma assíncrona pelo admin-panel.js
    function observarLogin(tentativasRestantes) {
        if (window.auth && typeof window.auth.onAuthStateChanged === 'function') {
            window.auth.onAuthStateChanged(function (usuario) {
                if (usuario) {
                    carregarEquipes(true);
                    sincronizarBotao();
                }
            });
            return;
        }
        if (tentativasRestantes > 0) {
            setTimeout(function () { observarLogin(tentativasRestantes - 1); }, 500);
        }
    }

    lerCache();

    window.EQUIPES_PADRAO = EQUIPES_PADRAO;
    window.obterEquipes = obterEquipes;
    window.obterNomesEquipes = obterNomesEquipes;
    window.obterIconesEquipes = obterIconesEquipes;
    window.obterEmojiEquipe = obterEmojiEquipe;
    window.obterMapaSLAEquipes = obterMapaSLAEquipes;
    window.criarMapaEquipesVazio = criarMapaEquipesVazio;
    window.gerarOpcoesEquipes = gerarOpcoesEquipes;
    window.popularSelectsEquipes = popularSelectsEquipes;
    window.carregarEquipes = carregarEquipes;
    window.abrirModalNovaEquipe = abrirModalNovaEquipe;
    window.fecharModalNovaEquipe = fecharModalNovaEquipe;
    window.criarNovaEquipe = criarNovaEquipe;

    if (document.readyState === 'loading') {
        document.addEventListener('DOMContentLoaded', iniciarInterface);
    } else {
        iniciarInterface();
    }
})();
