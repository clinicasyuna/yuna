// Testes das regras do Firestore (../../firestore.rules) no emulador.
// Requisitos: Firebase CLI e Java 21 ou superior.
// Como rodar, a partir desta pasta:  npm ci   e depois   npm test
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const test = require('node:test');
const { initializeTestEnvironment, assertSucceeds, assertFails } = require('@firebase/rules-unit-testing');
const { serverTimestamp, deleteField, Timestamp } = require('firebase/firestore');

const REGRAS = process.env.YUNA_RULES || path.join(__dirname, '..', '..', 'firestore.rules');
let env;

const U = {
    anon: null,
    bia: ['biaUid', 'bia@x.test'],        // pré-cadastro já ativado: documento "pre2", id diferente do uid
    caio: ['caioUid', 'caio@x.test'],     // autocadastro antigo: documento com id = uid, sem campo "ativo"
    ana: ['anaUid', 'ana@x.test'],        // pré-cadastro pendente: documento "pre1"
    novo: ['novoUid', 'novo@x.test'],     // conta recém-criada, sem cadastro
    mal: ['malUid', 'mal@x.test'],        // usuário logado sem relação com os dados
    manut: ['manutUid', 'manut@x.test'],
    hig: ['higUid', 'hig@x.test'],
    hotel: ['hotelUid', 'hotel@x.test'],  // equipe só com o campo "departamento"
    eqInativa: ['eqInativaUid', 'eqi@x.test'],
    admin: ['adminUid', 'admin@x.test'],
    adminInativo: ['adminInativoUid', 'admi@x.test'],
    supervisor: ['supervisorUid', 'supervisor@x.test'],
    superAdmin: ['superUid', 'super@x.test']
};

function db(quem) {
    const u = U[quem];
    return u ? env.authenticatedContext(u[0], { email: u[1] }).firestore() : env.unauthenticatedContext().firestore();
}

async function semear() {
    await env.clearFirestore();
    await env.withSecurityRulesDisabled(async ctx => {
        const d = ctx.firestore();
        const set = (caminho, dados) => d.doc(caminho).set(dados);
        await Promise.all([
            set('usuarios_admin/superUid', { role: 'super_admin', ativo: true, email: 'super@x.test' }),
            set('usuarios_admin/adminUid', { role: 'admin', ativo: true, email: 'admin@x.test' }),
            set('usuarios_admin/adminInativoUid', { role: 'admin', ativo: false, email: 'admi@x.test' }),
            set('usuarios_equipe/manutUid', { equipe: 'manutencao', departamento: 'manutencao', ativo: true, email: 'manut@x.test' }),
            set('usuarios_equipe/higUid', { equipe: 'higienizacao', departamento: 'higienizacao', ativo: true, email: 'hig@x.test' }),
            set('usuarios_equipe/hotelUid', { departamento: 'hotelaria', ativo: true, email: 'hotel@x.test' }),
            set('usuarios_equipe/eqInativaUid', { equipe: 'manutencao', ativo: false, email: 'eqi@x.test' }),
            set('usuarios_acompanhantes/pre1', { email: 'ana@x.test', nome: 'Ana', quarto: '101', senha: '123456', ativo: true, preCadastro: true, id: 'pre1' }),
            set('usuarios_acompanhantes/pre2', { email: 'bia@x.test', nome: 'Bia', quarto: '102', ativo: true, preCadastro: false, uid: 'biaUid' }),
            set('usuarios_acompanhantes/caioUid', { email: 'caio@x.test', nome: 'Caio', quarto: '103' }),
            set('quartos_ocupados/101', { acompanhanteId: 'pre1', acompanhanteNome: 'Ana', acompanhanteEmail: 'ana@x.test', ocupadoEm: 'x' }),
            set('quartos_ocupados/102', { acompanhanteId: 'biaUid', acompanhanteNome: 'Bia', acompanhanteEmail: 'bia@x.test', ocupadoEm: 'x' }),
            set('quartos_ocupados/103', { quarto: '103', acompanhanteId: 'caioUid', acompanhanteEmail: 'caio@x.test', ativo: true }),
            set('quartos_ocupados/104', { quarto: '104', acompanhanteId: 'antigoUid', ativo: false }),
            set('solicitacoes/s1', { usuarioId: 'biaUid', userId: 'biaUid', equipe: 'manutencao', status: 'pendente', prioridade: 'media', avaliada: false }),
            set('solicitacoes/s2', { usuarioId: 'caioUid', userId: 'caioUid', equipe: 'higienizacao', status: 'finalizada', avaliada: false, finalizadoEm: 5 }),
            set('solicitacoes/s3', { userId: 'biaUid', equipe: 'hotelaria', status: 'finalizado', avaliada: false, finalizadoEm: 3 }),
            set('solicitacoes/s4', { equipe: 'manutencao', status: 'pendente' }),
            set('avaliacoes_satisfacao/a1', { usuarioId: 'caioUid', solicitacaoId: 's2', nota: 5, dataAvaliacao: 1 }),
            set('equipes/nutricao', { nome: 'Nutrição', ativo: true, slaMinutos: 60 }),
            set('audit_logs/l1', { userId: 'biaUid', action: 'create', timestamp: 1 }),
            set('admin_push_tokens/outro_t', { userId: 'outroUid', token: 't' }),
            set('acompanhantes_push_tokens/caioUid_b', { uid: 'caioUid', token: 't', enabled: true }),
            set('contadores_solicitacao/20261208', { sequencia: 4, data: '20261208' }),
            set('usuarios_online/adminUid', { online: true })
        ]);
    });
}

const avaliacaoPortal = { avaliada: true, avaliadoEm: 9, notaAvaliacao: 5, recomendacao: 'sim', status: 'finalizada' };
const novaSolicitacao = uid => ({ usuarioId: uid, userId: uid, equipe: 'nutricao', status: 'pendente', prioridade: 'media', tipo: 'geral', descricao: 'x' });

// [descrição, quem, 'ok' | 'no', operação]
const CASOS = [
    // ---------- Sem login ----------
    ['anônimo não lista solicitações', 'anon', 'no', d => d.collection('solicitacoes').get()],
    ['anônimo não lê equipes', 'anon', 'no', d => d.collection('equipes').get()],
    ['anônimo não consulta quartos', 'anon', 'no', d => d.collection('quartos_ocupados').where('quarto', '==', '101').where('ativo', '==', true).get()],
    ['anônimo não consulta pré-cadastro (senha em texto puro)', 'anon', 'no', d => d.collection('usuarios_acompanhantes').where('email', '==', 'ana@x.test').where('preCadastro', '==', true).get()],
    ['anônimo não lê administradores', 'anon', 'no', d => d.collection('usuarios_admin').where('email', '==', 'super@x.test').get()],
    ['anônimo não cria solicitação', 'anon', 'no', d => d.collection('solicitacoes').add(novaSolicitacao('x'))],
    ['anônimo não grava log', 'anon', 'no', d => d.collection('audit_logs').add({ action: 'x' })],

    // ---------- Acompanhante: perfil ----------
    ['acompanhante lê o próprio documento pelo uid (mesmo inexistente)', 'bia', 'ok', d => d.doc('usuarios_acompanhantes/biaUid').get()],
    ['acompanhante encontra o cadastro pelo e-mail', 'bia', 'ok', d => d.collection('usuarios_acompanhantes').where('email', '==', 'bia@x.test').limit(1).get()],
    ['acompanhante corrige o uid do próprio cadastro', 'bia', 'ok', d => d.doc('usuarios_acompanhantes/pre2').update({ uid: 'biaUid', ultimaCorrecaoUID: 1 })],
    ['acompanhante não lista todos os acompanhantes', 'bia', 'no', d => d.collection('usuarios_acompanhantes').where('ativo', '==', true).get()],
    ['acompanhante não busca cadastro de outro e-mail', 'bia', 'no', d => d.collection('usuarios_acompanhantes').where('email', '==', 'caio@x.test').get()],
    ['acompanhante não lê cadastro de outro', 'bia', 'no', d => d.doc('usuarios_acompanhantes/caioUid').get()],
    ['acompanhante não altera cadastro de outro', 'bia', 'no', d => d.doc('usuarios_acompanhantes/caioUid').update({ nome: 'X' })],
    ['acompanhante não troca o e-mail de um cadastro para se apropriar dele', 'bia', 'no', d => d.doc('usuarios_acompanhantes/pre2').update({ uid: 'biaUid', email: 'outro@x.test' })],
    ['acompanhante cria o próprio documento ao salvar o perfil', 'bia', 'ok', d => d.doc('usuarios_acompanhantes/biaUid').set({ nome: 'Bia', email: 'bia@x.test', telefone: '1', quarto: '102', uid: 'biaUid', criadoEm: 1 })],
    ['autocadastro antigo atualiza o próprio perfil', 'caio', 'ok', d => d.doc('usuarios_acompanhantes/caioUid').update({ nome: 'Caio B', telefone: '2', atualizadoEm: 1 })],
    ['acompanhante não exclui cadastro', 'caio', 'no', d => d.doc('usuarios_acompanhantes/caioUid').delete()],
    ['portal consulta o próprio uid em usuarios_admin sem erro', 'bia', 'ok', d => d.doc('usuarios_admin/biaUid').get()],
    ['portal consulta o próprio uid em usuarios_equipe sem erro', 'bia', 'ok', d => d.doc('usuarios_equipe/biaUid').get()],
    ['portal consulta usuarios_equipe pelo próprio e-mail', 'bia', 'ok', d => d.collection('usuarios_equipe').where('email', '==', 'bia@x.test').get()],
    ['acompanhante não lista administradores', 'bia', 'no', d => d.collection('usuarios_admin').get()],
    ['acompanhante não lista equipes de usuários', 'bia', 'no', d => d.collection('usuarios_equipe').get()],
    ['acompanhante não se promove a administrador', 'bia', 'no', d => d.doc('usuarios_admin/biaUid').set({ role: 'super_admin', ativo: true })],
    ['acompanhante não se cadastra como equipe', 'bia', 'no', d => d.doc('usuarios_equipe/biaUid').set({ equipe: 'manutencao', ativo: true })],
    ['histórico de perfil do próprio usuário', 'bia', 'ok', d => d.collection('historico_perfil').add({ usuarioId: 'biaUid', alteracoes: { nome: {} }, dataAlteracao: 1 })],
    ['histórico de perfil em nome de outro é recusado', 'bia', 'no', d => d.collection('historico_perfil').add({ usuarioId: 'caioUid', alteracoes: {} })],

    // ---------- Acompanhante: solicitações ----------
    ['acompanhante cria solicitação para equipe padrão ou personalizada', 'bia', 'ok', d => d.collection('solicitacoes').add(novaSolicitacao('biaUid'))],
    ['autocadastro antigo (sem campo ativo) cria solicitação', 'caio', 'ok', d => d.collection('solicitacoes').add(novaSolicitacao('caioUid'))],
    ['acompanhante não cria solicitação em nome de outro', 'bia', 'no', d => d.collection('solicitacoes').add(novaSolicitacao('caioUid'))],
    ['lista as próprias solicitações por usuarioId', 'bia', 'ok', d => d.collection('solicitacoes').where('usuarioId', '==', 'biaUid').limit(50).get()],
    ['lista as próprias solicitações por userId (legado)', 'bia', 'ok', d => d.collection('solicitacoes').where('userId', '==', 'biaUid').limit(50).get()],
    ['listener de avaliação pendente (userId + status + avaliada)', 'bia', 'ok', d => d.collection('solicitacoes').where('userId', '==', 'biaUid').where('status', '==', 'finalizada').where('avaliada', '==', false).get()],
    ['avaliações pendentes ordenadas por finalizadoEm', 'bia', 'ok', d => d.collection('solicitacoes').where('userId', '==', 'biaUid').where('status', '==', 'finalizada').orderBy('finalizadoEm', 'desc').limit(20).get()],
    ['estatísticas do mês (usuarioId + criadoEm)', 'bia', 'ok', d => d.collection('solicitacoes').where('usuarioId', '==', 'biaUid').where('criadoEm', '>=', '2026-12-01').get()],
    ['acompanhante não lista solicitações de outro', 'bia', 'no', d => d.collection('solicitacoes').where('usuarioId', '==', 'caioUid').get()],
    ['acompanhante não lista todas as solicitações', 'bia', 'no', d => d.collection('solicitacoes').get()],
    ['acompanhante não lista por equipe', 'bia', 'no', d => d.collection('solicitacoes').where('equipe', '==', 'manutencao').get()],
    ['abre a própria solicitação', 'bia', 'ok', d => d.doc('solicitacoes/s1').get()],
    ['abre solicitação antiga só com userId', 'bia', 'ok', d => d.doc('solicitacoes/s3').get()],
    ['não abre solicitação de outro', 'bia', 'no', d => d.doc('solicitacoes/s2').get()],
    ['registra a avaliação na própria solicitação finalizada', 'caio', 'ok', d => d.doc('solicitacoes/s2').update(avaliacaoPortal)],
    ['registra a avaliação em solicitação antiga com status "finalizado"', 'bia', 'ok', d => d.doc('solicitacoes/s3').update(avaliacaoPortal)],
    ['não finaliza a própria solicitação pendente', 'bia', 'no', d => d.doc('solicitacoes/s1').update(avaliacaoPortal)],
    ['não muda a equipe da própria solicitação', 'bia', 'no', d => d.doc('solicitacoes/s1').update({ equipe: 'hotelaria' })],
    ['não muda a prioridade depois de enviar', 'bia', 'no', d => d.doc('solicitacoes/s1').update({ prioridade: 'urgente' })],
    ['não avalia solicitação de outro', 'bia', 'no', d => d.doc('solicitacoes/s2').update(avaliacaoPortal)],
    ['não exclui a própria solicitação', 'bia', 'no', d => d.doc('solicitacoes/s1').delete()],
    ['grava a avaliação de satisfação', 'caio', 'ok', d => d.collection('avaliacoes_satisfacao').add({ usuarioId: 'caioUid', solicitacaoId: 's2', nota: 5 })],
    ['não grava avaliação em nome de outro', 'bia', 'no', d => d.collection('avaliacoes_satisfacao').add({ usuarioId: 'caioUid', solicitacaoId: 's2', nota: 1 })],
    ['não lê avaliação de outro', 'bia', 'no', d => d.doc('avaliacoes_satisfacao/a1').get()],
    ['número sequencial em transação', 'bia', 'ok', d => d.runTransaction(async tx => {
        const ref = d.doc('contadores_solicitacao/20261209');
        const atual = await tx.get(ref);
        tx.set(ref, { sequencia: (atual.exists ? atual.data().sequencia : 0) + 1, data: '20261209' }, { merge: true });
    })],
    ['acompanhante não apaga contador', 'bia', 'no', d => d.doc('contadores_solicitacao/20261208').delete()],
    ['grava log de auditoria (audit_logs)', 'bia', 'ok', d => d.collection('audit_logs').add({ userId: 'biaUid', action: 'create' })],
    ['não lê logs de auditoria', 'bia', 'no', d => d.collection('audit_logs').get()],
    ['não altera log de auditoria', 'bia', 'no', d => d.doc('audit_logs/l1').update({ action: 'x' })],
    ['grava log legado com o próprio usuarioId', 'bia', 'ok', d => d.collection('logs_auditoria').add({ usuarioId: 'biaUid', acao: 'login' })],
    ['não grava log legado em nome de outro', 'bia', 'no', d => d.collection('logs_auditoria').add({ usuarioId: 'caioUid', acao: 'login' })],
    ['lê as equipes personalizadas', 'bia', 'ok', d => d.collection('equipes').get()],
    ['acompanhante não cria equipe', 'bia', 'no', d => d.doc('equipes/invasao').set({ nome: 'Invasão' })],
    ['registra o próprio token de push (merge)', 'bia', 'ok', async d => {
        await d.doc('acompanhantes_push_tokens/biaUid_b').set({ uid: 'biaUid', token: 't', enabled: true }, { merge: true });
        await d.doc('acompanhantes_push_tokens/biaUid_b').set({ uid: 'biaUid', token: 't2', enabled: true }, { merge: true });
    }],
    ['consulta e desativa os próprios tokens de push', 'caio', 'ok', async d => {
        await d.collection('acompanhantes_push_tokens').where('uid', '==', 'caioUid').get();
        await d.doc('acompanhantes_push_tokens/caioUid_b').update({ enabled: false, deletedAt: 'x' });
    }],
    ['não lê token de push de outro', 'bia', 'no', d => d.doc('acompanhantes_push_tokens/caioUid_b').get()],
    ['envia eventos de uso em lote', 'bia', 'ok', d => {
        const lote = d.batch();
        lote.set(d.doc('analytics_events/e1'), { id: 'e1', eventName: 'app_opened' });
        lote.set(d.doc('analytics_events/e2'), { id: 'e2', eventName: 'x' });
        return lote.commit();
    }],
    ['não lê eventos de uso', 'bia', 'no', d => d.collection('analytics_events').where('eventName', '==', 'x').get()],
    ['não vê quem está online', 'bia', 'no', d => d.collection('usuarios_online').get()],

    // ---------- Acompanhante: quartos ----------
    ['consulta se um quarto está livre', 'bia', 'ok', d => d.collection('quartos_ocupados').where('quarto', '==', '105').where('ativo', '==', true).get()],
    ['libera o próprio quarto ao trocar', 'bia', 'ok', d => d.doc('quartos_ocupados/102').update({ ativo: false, liberadoEm: 1 })],
    ['ocupa o novo quarto pelo perfil', 'bia', 'ok', d => d.collection('quartos_ocupados').add({ quarto: '105', acompanhante: { nome: 'Bia' }, usuarioId: 'biaUid', dataOcupacao: 1, ativo: true })],
    ['não libera o quarto de outro', 'bia', 'no', d => d.doc('quartos_ocupados/103').update({ ativo: false })],
    ['não transfere o próprio quarto para outro usuário', 'bia', 'no', d => d.doc('quartos_ocupados/102').update({ acompanhanteId: 'malUid' })],
    ['não registra quarto em nome de outro', 'bia', 'no', d => d.collection('quartos_ocupados').add({ quarto: '107', usuarioId: 'caioUid', ativo: true })],
    ['não exclui registro de quarto', 'bia', 'no', d => d.doc('quartos_ocupados/102').delete()],

    // ---------- Pré-cadastro (primeiro acesso) ----------
    ['pré-cadastro: localiza o próprio pré-cadastro', 'ana', 'ok', d => d.collection('usuarios_acompanhantes').where('email', '==', 'ana@x.test').where('preCadastro', '==', true).get()],
    ['pré-cadastro: ativa a conta', 'ana', 'ok', d => d.doc('usuarios_acompanhantes/pre1').update({ uid: 'anaUid', email: 'ana@x.test', preCadastro: false, ativadoEm: 'x' })],
    ['pré-cadastro: assume o quarto reservado', 'ana', 'ok', d => d.doc('quartos_ocupados/101').update({ acompanhanteId: 'anaUid' })],
    ['pré-cadastro: cria solicitação logo após ativar', 'ana', 'ok', d => d.collection('solicitacoes').add(novaSolicitacao('anaUid'))],
    ['outro usuário não lê o pré-cadastro alheio', 'mal', 'no', d => d.collection('usuarios_acompanhantes').where('email', '==', 'ana@x.test').where('preCadastro', '==', true).get()],
    ['outro usuário não ativa o pré-cadastro alheio', 'mal', 'no', d => d.doc('usuarios_acompanhantes/pre1').update({ uid: 'malUid', preCadastro: false })],
    ['outro usuário não assume quarto reservado', 'mal', 'no', d => d.doc('quartos_ocupados/101').update({ acompanhanteId: 'malUid' })],

    // ---------- Conta nova, sem cadastro ----------
    ['conta nova: confere o quarto pelo id e pela consulta', 'novo', 'ok', async d => {
        await d.doc('quartos_ocupados/105').get();
        await d.collection('quartos_ocupados').where('quarto', '==', '105').where('ativo', '==', true).get();
    }],
    ['conta nova: grava o próprio cadastro e reserva quarto livre', 'novo', 'ok', async d => {
        await d.doc('usuarios_acompanhantes/novoUid').set({ email: 'novo@x.test', nome: 'Novo', telefone: '1', quarto: '105', tipo: 'acompanhante', criadoEm: 1, ativo: true });
        await d.doc('quartos_ocupados/105').set({ quarto: '105', acompanhanteId: 'novoUid', acompanhanteEmail: 'novo@x.test', acompanhanteNome: 'Novo', dataOcupacao: 1, ativo: true, metodo: 'Cadastro sequencial' });
    }],
    ['conta nova: não assume registro de quarto de outro, mesmo liberado', 'novo', 'no', d => d.doc('quartos_ocupados/104').set({ quarto: '104', acompanhanteId: 'novoUid', acompanhanteEmail: 'novo@x.test', acompanhanteNome: 'Novo', dataOcupacao: 1, ativo: true })],
    ['conta nova: não toma quarto ocupado', 'novo', 'no', d => d.doc('quartos_ocupados/103').set({ quarto: '103', acompanhanteId: 'novoUid', ativo: true })],
    ['conta nova: não toma quarto reservado pelo painel', 'novo', 'no', d => d.doc('quartos_ocupados/101').set({ quarto: '101', acompanhanteId: 'novoUid', ativo: true })],
    ['conta nova: não cria cadastro com id de outro', 'novo', 'no', d => d.doc('usuarios_acompanhantes/outroId').set({ email: 'novo@x.test', nome: 'Novo' })],

    // ---------- Equipe ----------
    ['equipe: login consulta o próprio uid em usuarios_admin sem erro', 'manut', 'ok', d => d.doc('usuarios_admin/manutUid').get()],
    ['equipe: login lê o próprio cadastro', 'manut', 'ok', d => d.doc('usuarios_equipe/manutUid').get()],
    ['equipe: lista as solicitações da própria equipe', 'manut', 'ok', d => d.collection('solicitacoes').where('equipe', '==', 'manutencao').get()],
    ['equipe: métricas da própria equipe (limit 500)', 'manut', 'ok', d => d.collection('solicitacoes').limit(500).where('equipe', '==', 'manutencao').get()],
    ['equipe só com "departamento" lista as próprias solicitações', 'hotel', 'ok', d => d.collection('solicitacoes').where('equipe', '==', 'hotelaria').get()],
    ['equipe: não lista todas as solicitações', 'manut', 'no', d => d.collection('solicitacoes').get()],
    ['equipe: não lista solicitações de outra equipe', 'manut', 'no', d => d.collection('solicitacoes').where('equipe', '==', 'higienizacao').get()],
    ['equipe: abre e atualiza solicitação da própria equipe', 'manut', 'ok', async d => {
        await d.doc('solicitacoes/s1').get();
        await d.doc('solicitacoes/s1').update({ status: 'em-andamento', responsavel: 'x' });
    }],
    ['equipe: atualiza solicitação sem dono da própria equipe', 'manut', 'ok', d => d.doc('solicitacoes/s4').update({ status: 'finalizada' })],
    ['equipe: não abre solicitação de outra equipe', 'manut', 'no', d => d.doc('solicitacoes/s2').get()],
    ['equipe: não atualiza solicitação de outra equipe', 'manut', 'no', d => d.doc('solicitacoes/s2').update({ status: 'cancelada' })],
    ['equipe: não exclui solicitação', 'manut', 'no', d => d.doc('solicitacoes/s1').delete()],
    ['equipe: busca dados do acompanhante por e-mail e por id', 'manut', 'ok', async d => {
        await d.collection('usuarios_acompanhantes').where('email', '==', 'bia@x.test').get();
        await d.doc('usuarios_acompanhantes/pre2').get();
    }],
    ['equipe: confere e-mail em usuarios_equipe', 'manut', 'ok', d => d.collection('usuarios_equipe').where('email', '==', 'hig@x.test').get()],
    ['equipe (não higienização): não cadastra acompanhante', 'manut', 'no', d => d.doc('usuarios_acompanhantes/novoPre').set({ email: 'z@x.test', preCadastro: true, ativo: true })],
    ['equipe (não higienização): não remove acompanhante', 'manut', 'no', d => d.doc('usuarios_acompanhantes/pre2').delete()],
    ['equipe (não higienização): não reserva nem libera quarto', 'manut', 'no', d => d.doc('quartos_ocupados/102').delete()],
    ['equipe: registra avaliação colhida no atendimento', 'manut', 'ok', d => d.collection('avaliacoes_satisfacao').add({ solicitacaoId: 's1', avaliacao: 5, avaliadoPor: 'Equipe' })],
    ['equipe: não lista avaliações', 'manut', 'no', d => d.collection('avaliacoes_satisfacao').get()],
    ['equipe: marca presença e registra token de push', 'manut', 'ok', async d => {
        await d.doc('usuarios_online/manutUid').set({ online: true });
        await d.doc('admin_push_tokens/manutUid_h').set({ userId: 'manutUid', token: 't', enabled: true }, { merge: true });
        await d.doc('admin_push_tokens/manutUid_h').set({ userId: 'manutUid', token: 't2', enabled: true }, { merge: true });
        await d.doc('admin_push_tokens/manutUid_h').delete();
    }],
    ['equipe: não altera token de push de outro', 'manut', 'no', d => d.doc('admin_push_tokens/outro_t').set({ userId: 'manutUid', token: 'x' }, { merge: true })],
    ['equipe: não lê administradores', 'manut', 'no', d => d.collection('usuarios_admin').get()],
    ['equipe: não altera o próprio cadastro (trocar de equipe)', 'manut', 'no', d => d.doc('usuarios_equipe/manutUid').update({ equipe: 'higienizacao' })],
    ['equipe: não cria equipe', 'manut', 'no', d => d.doc('equipes/nova').set({ nome: 'Nova' })],
    ['equipe: não lê logs de auditoria', 'manut', 'no', d => d.collection('audit_logs').get()],
    ['equipe inativa não lista solicitações', 'eqInativa', 'no', d => d.collection('solicitacoes').where('equipe', '==', 'manutencao').get()],
    ['equipe inativa não atualiza solicitação', 'eqInativa', 'no', d => d.doc('solicitacoes/s1').update({ status: 'finalizada' })],

    // ---------- Higienização (gestão de acompanhantes) ----------
    ['higienização: acompanha a lista de acompanhantes', 'hig', 'ok', d => d.collection('usuarios_acompanhantes').get()],
    ['higienização: cadastra acompanhante e reserva quarto', 'hig', 'ok', async d => {
        await d.collection('usuarios_acompanhantes').where('email', '==', 'z@x.test').get();
        await d.collection('usuarios_equipe').where('email', '==', 'z@x.test').get();
        await d.doc('quartos_ocupados/106').get();
        await d.doc('usuarios_acompanhantes/novoPre').set({ nome: 'Z', email: 'z@x.test', quarto: '106', senha: '123456', tipo: 'acompanhante', ativo: true, preCadastro: true, id: 'novoPre' });
        await d.doc('quartos_ocupados/106').set({ acompanhanteId: 'novoPre', acompanhanteNome: 'Z', acompanhanteEmail: 'z@x.test', ocupadoEm: 'x' });
    }],
    ['higienização: remove acompanhante e libera quarto', 'hig', 'ok', async d => {
        await d.doc('usuarios_acompanhantes/pre2').get();
        await d.doc('usuarios_acompanhantes/pre2').delete();
        await d.doc('quartos_ocupados/102').delete();
        await d.doc('usuarios_acompanhantes/biaUid').delete();
    }],
    ['higienização: não vira administrador', 'hig', 'no', d => d.doc('usuarios_admin/higUid').set({ role: 'admin', ativo: true })],

    // ---------- Administrador ----------
    ['admin: lista e exporta todas as solicitações', 'admin', 'ok', d => d.collection('solicitacoes').get()],
    ['admin: atualiza qualquer solicitação', 'admin', 'ok', d => d.doc('solicitacoes/s2').update({ status: 'cancelada' })],
    ['admin: não exclui solicitação', 'admin', 'no', d => d.doc('solicitacoes/s1').delete()],
    ['admin: lista usuários', 'admin', 'ok', async d => {
        await d.collection('usuarios_admin').get();
        await d.collection('usuarios_equipe').get();
        await d.collection('usuarios_acompanhantes').get();
    }],
    ['admin: cria e edita usuário de equipe', 'admin', 'ok', async d => {
        await d.doc('usuarios_equipe/novaEq').set({ nome: 'N', email: 'n@x.test', equipe: 'nutricao', departamento: 'nutricao', role: 'equipe', ativo: true });
        await d.doc('usuarios_equipe/novaEq').update({ ativo: false });
    }],
    ['admin: não cria administrador', 'admin', 'no', d => d.doc('usuarios_admin/outroAdm').set({ role: 'admin', ativo: true })],
    ['admin: não se promove a super administrador', 'admin', 'no', d => d.doc('usuarios_admin/adminUid').update({ role: 'super_admin' })],
    ['admin: não exclui usuário de equipe', 'admin', 'no', d => d.doc('usuarios_equipe/manutUid').delete()],
    ['admin: gerencia acompanhantes e quartos', 'admin', 'ok', async d => {
        await d.doc('usuarios_acompanhantes/novoPre').set({ email: 'z@x.test', preCadastro: true, ativo: true });
        await d.doc('usuarios_acompanhantes/pre1').update({ nome: 'Ana M', quarto: '108' });
        await d.doc('quartos_ocupados/108').set({ acompanhanteId: 'pre1', email: 'ana@x.test', nome: 'Ana M' });
        await d.doc('quartos_ocupados/101').delete();
        await d.doc('usuarios_acompanhantes/novoPre').delete();
    }],
    ['admin: cria equipe em transação', 'admin', 'ok', d => d.runTransaction(async tx => {
        const ref = d.doc('equipes/recepcao');
        const atual = await tx.get(ref);
        assert.equal(atual.exists, false);
        tx.set(ref, { id: 'recepcao', nome: 'Recepção', icone: 'concierge-bell', emoji: '🛎️', slaMinutos: 90, ativo: true, criadoEm: 1, criadoPor: 'admin@x.test' });
    })],
    ['admin: não cria equipe com identificador inválido', 'admin', 'no', d => d.doc('equipes/Recepção 1').set({ nome: 'Recepção' })],
    ['admin: não cria equipe com nome de 1 letra', 'admin', 'no', d => d.doc('equipes/rc').set({ nome: 'R' })],
    ['admin: não exclui equipe', 'admin', 'no', d => d.doc('equipes/nutricao').delete()],
    ['admin: pesquisa de satisfação e auditoria', 'admin', 'ok', async d => {
        await d.collection('avaliacoes_satisfacao').orderBy('dataAvaliacao', 'desc').limit(100).get();
        await d.collection('audit_logs').orderBy('timestamp', 'desc').limit(500).get();
        await d.collection('usuarios_online').get();
        await d.collection('historico_perfil').get();
    }],
    ['admin: não exclui avaliações', 'admin', 'no', d => d.doc('avaliacoes_satisfacao/a1').delete()],
    ['admin: não altera log de auditoria', 'admin', 'no', d => d.doc('audit_logs/l1').delete()],
    ['admin inativo não lista solicitações', 'adminInativo', 'no', d => d.collection('solicitacoes').get()],
    ['admin inativo não lista usuários', 'adminInativo', 'no', d => d.collection('usuarios_equipe').get()],

    // ---------- Super administrador ----------
    ['super admin: cria, edita e remove administradores', 'superAdmin', 'ok', async d => {
        await d.doc('usuarios_admin/novoAdm').set({ nome: 'A', email: 'a@x.test', role: 'admin', ativo: true });
        await d.doc('usuarios_admin/novoAdm').update({ 'permissoes.verRelatorios': true });
        await d.doc('usuarios_admin/novoAdm').delete();
    }],
    ['super admin: exclui usuário de equipe e equipe', 'superAdmin', 'ok', async d => {
        await d.doc('usuarios_equipe/eqInativaUid').delete();
        await d.doc('equipes/nutricao').delete();
    }],
    ['super admin: limpeza de dados de teste', 'superAdmin', 'ok', async d => {
        await d.doc('solicitacoes/s4').delete();
        await d.doc('avaliacoes_satisfacao/a1').delete();
        await d.doc('contadores_solicitacao/20261208').delete();
        await d.doc('quartos_ocupados/104').delete();
    }],
    ['super admin: não altera log de auditoria', 'superAdmin', 'no', d => d.doc('audit_logs/l1').update({ action: 'x' })]
];

test.before(async () => {
    env = await initializeTestEnvironment({
        projectId: 'demo-yuna-regras',
        firestore: { rules: fs.readFileSync(REGRAS, 'utf8'), host: '127.0.0.1', port: 8089 }
    });
});

test.after(async () => { await env.cleanup(); });

for (const [descricao, quem, esperado, operacao] of CASOS) {
    test(`${esperado === 'ok' ? 'PERMITE' : 'BLOQUEIA'} · ${descricao}`, async () => {
        await semear();
        const resultado = Promise.resolve().then(() => operacao(db(quem)));
        await (esperado === 'ok' ? assertSucceeds(resultado) : assertFails(resultado));
    });
}

const papelSupervisor = 'gestor_operacional';
const [uid, email] = U.supervisor;
const nome = 'Clara';
const agora = () => new Date().toISOString();
const fimPausa = { slaEmPausa: false, pausaAtiva: null, motivoPausa: null };
function iniciar(t = agora()) {
    return { status: 'em-andamento', dataAtualizacao: t, responsavel: nome,
        dataInicioAtendimento: t, tempoInicioAtendimento: serverTimestamp(),
        tempoEsperaMinutos: 3, metricas: { tempoEspera: 3, dataInicio: t } };
}
function pausar(t = agora()) {
    const motivo = 'Aguardando material';
    return { slaEmPausa: true, motivoPausa: motivo, ultimaAtualizacao: t,
        pausaAtiva: { motivo, dataInicio: t, timestamp: Timestamp.fromDate(new Date(t)), usuario: uid, email } };
}
function retomar(pausa, minutos = 0, historico = [], total = 0, t = agora()) {
    return { ...fimPausa, historicopauas: [...historico, { ...pausa, dataFim: t, duracao: minutos }],
        tempoTotalEmPausa: total + minutos, ultimaAtualizacao: t };
}
const criacao = '2026-01-01T10:00:00.000Z';
function finalizar(t = agora()) {
    return { status: 'finalizada', dataFinalizacao: t, dataAtualizacao: t, responsavel: nome,
        finalizadoEm: serverTimestamp(), tempoFinalizacao: serverTimestamp(), ...fimPausa };
}
function cancelar(t = agora()) {
    return { status: 'cancelada', dataAtualizacao: t, dataCancelamento: t, canceladoPor: nome,
        canceladoEm: serverTimestamp(), ...fimPausa, motivoCancelamento: 'Pedido duplicado' };
}
const evidencia = () => ({ nome: 'foto.png', tamanho: 512, tipo: 'image/png', uploadedAt: agora() });

async function prepararSupervisor({ ativo = true, dados = {} } = {}) {
    await semear();
    await env.withSecurityRulesDisabled(async ctx => {
        const d = ctx.firestore();
        await Promise.all([
            d.doc(`usuarios_admin/${uid}`).set({ role: papelSupervisor, nome, email, ativo }),
            // Uma identidade duplicada ou um chamado próprio não podem abrir um caminho alternativo.
            d.doc(`usuarios_equipe/${uid}`).set({ equipe: 'higienizacao', email, ativo: true }),
            d.doc('solicitacoes/operacional').set({ usuarioId: uid, userId: uid, equipe: 'higienizacao',
                status: 'pendente', criadoEm: criacao, avaliada: false, ...dados })
        ]);
    });
    const d = db('supervisor');
    return { d, ref: d.doc('solicitacoes/operacional') };
}

test('Supervisor: inicia, pausa e retoma mais de uma vez; finaliza com solução, evidências e métricas', async () => {
    const { d, ref } = await prepararSupervisor();
    await assertSucceeds(d.collection('solicitacoes').get());
    await assertSucceeds(d.collection('equipes').get());
    await assertSucceeds(d.doc(`usuarios_admin/${uid}`).get());
    await assertSucceeds(ref.update(iniciar()));
    let historico = [];
    for (let i = 0; i < 2; i++) {
        const pausa = pausar();
        await assertSucceeds(ref.update(pausa));
        const retomada = retomar((await ref.get()).data().pausaAtiva, 0, historico);
        await assertSucceeds(ref.update(retomada));
        historico = retomada.historicopauas;
    }
    const fim = finalizar();
    await assertSucceeds(ref.update({ ...fim, solucao: 'Peça substituída.',
        evidencias: Array.from({ length: 5 }, evidencia), possuiEvidencias: true,
        tempoTotalMinutos: 12, tempoTrabalhoMinutos: 9, metricas: {
            tempoTotal: 12, tempoTrabalho: 9, tempoEspera: 3, slaMinutos: 120, statusSLA: 'cumprido',
            prioridade: 'media', percentualSLA: 1000, finalizadoEm: fim.dataFinalizacao, criadoEm: criacao
        } }));
    assert.equal((await ref.get()).data().avaliada, false);
    await assertFails(ref.update(cancelar()));
    await assertFails(ref.update(iniciar()));
});

test('Supervisor: cancela ou finaliza pendentes e em andamento (inclusive aliases) sem reabrir avaliação', async () => {
    for (const status of ['pendente', 'em-andamento', 'em_andamento', 'em andamento']) {
        const { ref } = await prepararSupervisor({ dados: { status, avaliada: true } });
        await assertFails(ref.update({ ...finalizar(), avaliada: false }));
        await assertSucceeds(ref.update(finalizar()));
        assert.equal((await ref.get()).data().avaliada, true);
        const { ref: outra } = await prepararSupervisor({ dados: { status } });
        await assertSucceeds(outra.update(cancelar()));
        await assertFails(outra.update(finalizar()));
    }
    const d = db('supervisor');
    await assertFails(d.doc('solicitacoes/s4').update(finalizar()));
    await assertFails(d.doc('solicitacoes/s4').update({ ...finalizar(), avaliada: true }));
    await assertSucceeds(d.doc('solicitacoes/s4').update({ ...finalizar(), avaliada: false }));
});

test('Supervisor: métricas usam SLA personalizado e mantêm percentual e resultado coerentes', async () => {
    const { ref } = await prepararSupervisor({ dados: { equipe: 'nutricao', criadoEm: Timestamp.fromDate(new Date(criacao)) } });
    const fim = finalizar();
    const metricas = { tempoTotal: 80, tempoTrabalho: 30, tempoEspera: 0, slaMinutos: 60, statusSLA: 'violado',
        prioridade: 'media', percentualSLA: 75, finalizadoEm: fim.dataFinalizacao, criadoEm: criacao };
    const dados = { ...fim, tempoTotalMinutos: 80, tempoTrabalhoMinutos: 30, metricas };
    for (const alteracao of [{ percentualSLA: 100 }, { statusSLA: 'cumprido' }, { criadoEm: fim.dataFinalizacao },
        { slaMinutos: 8, percentualSLA: 10 }, { slaMinutos: 4800, percentualSLA: 6000, statusSLA: 'cumprido' }]) {
        await assertFails(ref.update({ ...dados, metricas: { ...metricas, ...alteracao } }));
    }
    await assertSucceeds(ref.update(dados));
});

test('Supervisor: vínculo de equipe e propriedade do chamado não ampliam transições ou campos', async () => {
    const { d, ref } = await prepararSupervisor();
    const inicio = iniciar();
    const fim = finalizar();
    for (const dados of [
        { status: 'finalizada' }, { ...inicio, usuarioId: 'outro' }, { ...inicio, equipe: 'hotelaria' },
        { ...inicio, prioridade: 'alta' }, { ...inicio, responsavel: 'Outra pessoa' },
        { ...inicio, metricas: { ...inicio.metricas, extras: true } }, { ...inicio, solucao: 'Antecipada' },
        { ...inicio, metricas: { ...inicio.metricas, tempoEspera: 999 } }, { ...fim, avaliada: true },
        { ...fim, avaliada: deleteField() }, { ...fim, satisfacao: { nota: 5 } }, { ...fim, notaAvaliacao: 1 },
        { ...fim, finalizadoEm: Timestamp.fromMillis(0) }, { ...cancelar(), canceladoPor: 'Outra pessoa' },
        { ...fim, possuiEvidencias: true }, { ...fim, evidencias: [evidencia()] },
        { ...fim, possuiEvidencias: true, evidencias: [...Array.from({ length: 4 }, evidencia), { ...evidencia(), url: 'https://x.test' }] },
        { ...fim, possuiEvidencias: true, evidencias: [{ ...evidencia(), tamanho: 10485761 }] },
        { ...fim, possuiEvidencias: true, evidencias: Array.from({ length: 6 }, evidencia) }, pausar()
    ]) await assertFails(ref.update(dados));
    await assertFails(ref.update(avaliacaoPortal));
    await assertFails(ref.delete());
    await assertFails(d.collection('solicitacoes').add(novaSolicitacao(uid)));
    await assertSucceeds(ref.update(inicio));
    await assertFails(ref.update({ status: 'pendente' }));
});

test('Supervisor: pausas têm autor autenticado; retomada preserva motivo, histórico e total acumulado', async () => {
    const historico = [{ motivo: 'Pausa anterior', duracao: 7 }];
    const { ref } = await prepararSupervisor({ dados: { status: 'em_andamento', historicopauas: historico, tempoTotalEmPausa: 7 } });
    // Horários inteiramente locais, independentes do momento em que a escrita sair da fila.
    const pa = pausar('2026-01-03T10:00:00.000Z');
    await assertFails(ref.update(retomar(pa.pausaAtiva)));
    for (const alteracao of [{ usuario: 'outro' }, { email: 'outra@x.test' }, { motivo: 'Divergente' }, { surpresa: 1 }]) {
        await assertFails(ref.update({ ...pa, pausaAtiva: { ...pa.pausaAtiva, ...alteracao } }));
    }
    await assertSucceeds(ref.update(pa));
    await assertFails(ref.update(pausar()));
    const ativa = (await ref.get()).data().pausaAtiva;
    const re = retomar(ativa, 5, historico, 7, '2026-01-03T10:04:59.000Z');
    await assertFails(ref.update({ ...re, tempoTotalEmPausa: 8 }));
    await assertFails(ref.update({ ...re, historicopauas: [re.historicopauas[1]] }));
    await assertFails(ref.update({ ...re, historicopauas: [historico[0], { ...re.historicopauas[1], motivo: 'Trocado' }] }));
    await assertFails(ref.update(retomar(ativa, 999, historico, 7)));
    await assertSucceeds(ref.update(re));
});

test('Supervisor: sem identidades, administração ou rotas de escrita do portal', async () => {
    const { d } = await prepararSupervisor();
    for (const colecao of ['usuarios_admin', 'usuarios_equipe', 'usuarios_acompanhantes', 'avaliacoes_satisfacao',
        'usuarios_online', 'audit_logs', 'logs_auditoria', 'quartos_ocupados']) {
        await assertFails(d.collection(colecao).get());
    }
    await assertFails(d.doc(`usuarios_admin/${uid}`).update({ role: 'super_admin' }));
    await assertFails(d.doc('usuarios_admin/adminUid').update({ senha: 'x' }));
    await assertFails(d.doc('usuarios_equipe/manutUid').update({ ativo: false }));
    await assertFails(d.doc('usuarios_acompanhantes/pre1').delete());
    await assertFails(d.doc(`usuarios_acompanhantes/${uid}`).set({ uid, email }));
    await assertFails(d.doc('quartos_ocupados/909').set({ acompanhanteId: uid }));
    await assertFails(d.collection('avaliacoes_satisfacao').add({ usuarioId: uid, nota: 5 }));
    await assertFails(d.doc('equipes/nutricao').update({ nome: 'Outra' }));
    await assertFails(d.doc('contadores_solicitacao/20261208').update({ sequencia: 0 }));
});

test('Supervisor: somente logs próprios imutáveis e presença própria, sem acesso ao monitoramento', async () => {
    const { d } = await prepararSupervisor();
    const log = { userId: uid, userEmail: email, userRole: papelSupervisor, resource: 'solicitacoes',
        action: 'update', resourceId: 's1', timestamp: serverTimestamp(), details: {}, metadata: {} };
    const logs = d.collection('audit_logs');
    const gravado = await assertSucceeds(logs.add(log));
    await assertFails(gravado.delete());
    await assertFails(logs.add({ ...log, userId: 'adminUid' }));
    await assertFails(logs.add({ ...log, userRole: 'super_admin' }));
    await assertFails(logs.add({ ...log, action: 'delete', resource: 'usuarios_admin' }));
    const legado = { acao: 'STATUS_CHANGE_ERROR', usuarioId: uid, usuarioEmail: email,
        userRole: papelSupervisor, timestamp: Timestamp.now(), detalhes: {} };
    await assertSucceeds(d.collection('logs_auditoria').add(legado));
    await assertFails(d.collection('logs_auditoria').add({ ...legado, usuarioId: 'anonimo' }));
    await assertFails(d.collection('logs_auditoria').add({ ...legado, acao: 'PASSWORD_CHANGED' }));
    const presenca = { userId: uid, email, role: papelSupervisor, status: 'online', page: '/admin/',
        lastActivity: serverTimestamp(), sessionId: 'sessao', sessionStart: Timestamp.now() };
    const propria = d.doc(`usuarios_online/${uid}`);
    await assertSucceeds(propria.set(presenca));
    await assertSucceeds(propria.set({ ...presenca, status: 'offline' }));
    await assertFails(propria.set({ ...presenca, role: 'admin' }));
    await assertFails(d.doc('usuarios_online/adminUid').set(presenca));
});

test('Supervisor inativo: nem atendimento, fila ou SLA mesmo com vínculo de equipe ativo', async () => {
    const { d, ref } = await prepararSupervisor({ ativo: false, dados: { status: 'em-andamento' } });
    await assertFails(d.collection('solicitacoes').get());
    await assertFails(ref.get());
    await assertFails(ref.update(pausar()));
    await assertFails(ref.update(cancelar()));
    await assertFails(d.collection('equipes').get());
    await assertFails(d.doc(`usuarios_admin/${uid}`).update({ ativo: true }));
});

test('Somente super_admin cria ou atribui o perfil Supervisor na coleção canônica', async () => {
    await prepararSupervisor();
    const perfil = { role: papelSupervisor, ativo: true, email };
    for (const ator of ['admin', 'hig', 'bia', 'supervisor']) {
        await assertFails(db(ator).doc('usuarios_admin/novoSupervisor').set(perfil));
        await assertFails(db(ator).doc('usuarios_admin/adminUid').update({ role: papelSupervisor }));
    }
    await assertFails(db('admin').doc('usuarios_equipe/manutUid').update({ role: papelSupervisor }));
    await assertFails(db('bia').doc('usuarios_acompanhantes/biaUid').set(perfil));
    await assertSucceeds(db('superAdmin').doc('usuarios_admin/novoSupervisor').set(perfil));
    await assertSucceeds(db('superAdmin').doc('usuarios_admin/adminInativoUid').update({ role: papelSupervisor, ativo: true }));
    await assertSucceeds(db('adminInativo').collection('solicitacoes').get());
});
