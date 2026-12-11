// Integração de verificação de admin e permissões do painel React para JS
// Adapte para uso no painel JS (admin-panel.js)

const PERMISSOES_GESTOR_OPERACIONAL = Object.freeze({
  verSolicitacoes: true, gerenciarSolicitacoes: true, verRelatorios: true
});

// Função para verificar se usuário é administrador (Firestore)
async function verificarUsuarioAdminJS(user, opcoesLeitura) {
  console.log('🎯🎯🎯 [VERIFICAR USUARIO DEBUG] Função chamada!');
  console.log('🎯🎯🎯 [VERIFICAR USUARIO DEBUG] user:', user?.email);
  console.log('🎯🎯🎯 [VERIFICAR USUARIO DEBUG] user.uid:', user?.uid);
  console.log('🎯🎯🎯 [VERIFICAR USUARIO DEBUG] window.db existe?', !!window.db);
  
  if (!user) {
    console.log('🎯🎯🎯 [VERIFICAR USUARIO DEBUG] User é null - retornando null');
    return null;
  }
  
  try {
    console.log('🔍 Verificando usuário admin:', user.email);
    
    console.log('🎯🎯🎯 [VERIFICAR USUARIO DEBUG] Consultando usuarios_admin...');
    // Verificar se existe na coleção usuarios_admin
    let adminDoc;
    try {
      adminDoc = await window.db.collection('usuarios_admin').doc(user.uid).get(opcoesLeitura);
    } catch (error) {
      if (error.code !== 'permission-denied') throw error;
      console.info('[PERMISSÕES] Acesso administrativo não concedido; verificando cadastro de equipe.');
    }
    console.log('🎯🎯🎯 [VERIFICAR USUARIO DEBUG] adminDoc.exists:', adminDoc?.exists);
    
    if (adminDoc?.exists) {
      const dadosAdmin = adminDoc.data();
      console.log('🎯🎯🎯 [VERIFICAR USUARIO DEBUG] Dados admin encontrados:', dadosAdmin);
      console.log('✅ Usuário admin encontrado:', dadosAdmin);
      
      if (dadosAdmin.ativo !== true) {
        console.log('🎯🎯🎯 [VERIFICAR USUARIO DEBUG] Usuario admin INATIVO');
        // Verificar se showToast existe antes de usar
        if (typeof window.showToast === 'function') {
          window.showToast('Erro', 'Usuário administrativo inativo', 'error');
        } else {
          console.error('[ERRO] Usuário administrativo inativo:', dadosAdmin.email);
        }
        return null;
      }
      
      console.log('🎯🎯🎯 [VERIFICAR USUARIO DEBUG] Usuario admin ATIVO - retornando dados');
      return {
        ...dadosAdmin,
        uid: user.uid,
        isEquipe: false,
        isAdmin: ['admin', 'super_admin'].includes(dadosAdmin.role),
        isSuperAdmin: dadosAdmin.role === 'super_admin'
      };
    }
    
    console.log('🎯🎯🎯 [VERIFICAR USUARIO DEBUG] Não encontrado em usuarios_admin, tentando usuarios_equipe...');
    // Verificar se é usuário de equipe
    const equipeDoc = await window.db.collection('usuarios_equipe').doc(user.uid).get(opcoesLeitura);
    console.log('🎯🎯🎯 [VERIFICAR USUARIO DEBUG] equipeDoc.exists:', equipeDoc.exists);
    
    if (equipeDoc.exists) {
      const dadosEquipe = equipeDoc.data();
      console.log('🎯🎯🎯 [VERIFICAR USUARIO DEBUG] Dados equipe encontrados:', dadosEquipe);
      console.log('👥 Usuário de equipe encontrado:', dadosEquipe);
      
      if (!dadosEquipe.ativo) {
        console.log('🎯🎯🎯 [VERIFICAR USUARIO DEBUG] Usuario equipe INATIVO');
        // Verificar se showToast existe antes de usar
        if (typeof window.showToast === 'function') {
          window.showToast('Erro', 'Usuário de equipe inativo', 'error');
        } else {
          console.error('[ERRO] Usuário de equipe inativo:', dadosEquipe.email);
        }
        return null;
      }
      
      console.log('🎯🎯🎯 [VERIFICAR USUARIO DEBUG] Usuario equipe ATIVO - retornando dados');
      return {
        ...dadosEquipe,
        uid: user.uid,
        equipe: dadosEquipe.equipe ?? dadosEquipe.departamento,
        isAdmin: false,
        isEquipe: true,
        role: 'equipe',
        permissoes: {
          verSolicitacoes: true,
          atualizarSolicitacoes: true,
          // Equipes NÃO podem criar usuários, gerenciar usuários, ver relatórios
          criarUsuarios: false,
          // EXCEÇÃO: Equipe de higienização pode criar acompanhantes
          criarAcompanhantes: dadosEquipe.departamento === 'higienizacao' || dadosEquipe.equipe === 'higienizacao',
          gerenciarDepartamentos: false,
          verRelatorios: false,
          gerenciarSolicitacoes: true
        }
      };
    }
    
    // Se não encontrou nem em admin nem em equipe
    console.log('🎯🎯🎯 [VERIFICAR USUARIO DEBUG] NÃO ENCONTRADO em nenhuma coleção!');
    console.log('❌ Usuário não encontrado em nenhuma coleção autorizada');
    
    // MODO DESENVOLVIMENTO COMPLETAMENTE REMOVIDO
    // Este usuário deve estar configurado corretamente nas coleções
    
    if (typeof window.showToast === 'function') {
      window.showToast('Erro', 'Usuário não autorizado a acessar o painel administrativo', 'error');
    } else {
      console.error('[ERRO] Usuário não autorizado:', user?.email);
    }
    return null;
    
  } catch (error) {
    console.log('🎯🎯🎯 [VERIFICAR USUARIO DEBUG] ERRO na função:', error);
    console.error('Erro ao verificar usuário admin:', error);
    
    // Se está offline, ainda assim não criar super admin automático
    if (error.code === 'unavailable' || error.message.includes('offline')) {
      console.log('🔄 Modo offline detectado, mas usuário deve estar previamente autorizado');
      if (typeof window.showToast === 'function') {
        window.showToast('Erro', 'Modo offline detectado. Apenas usuários previamente autorizados podem acessar.', 'error');
      } else {
        console.error('[ERRO] Modo offline - usuário não autorizado');
      }
      return null;
    }
    
    if (typeof window.showToast === 'function') {
      window.showToast('Erro', 'Falha ao verificar permissões: ' + (error.message || error), 'error');
    } else {
      console.error('[ERRO] Falha ao verificar permissões:', error);
    }
    return null;
  }
}

// Função para obter permissões do usuário
function temPermissaoJS(usuarioAdmin, permissao) {
  if (usuarioAdmin?.role === 'gestor_operacional') {
    return usuarioAdmin.ativo === true && PERMISSOES_GESTOR_OPERACIONAL[permissao] === true;
  }
  if (!usuarioAdmin || !usuarioAdmin.permissoes) return false;
  if (usuarioAdmin.role === 'super_admin') return true;
  // Aceita tanto 'criarUsuarios' quanto 'create_users' para compatibilidade
  if (permissao === 'create_users' && usuarioAdmin.permissoes['criarUsuarios'] === true) return true;
  if (permissao === 'create_acompanhantes' && usuarioAdmin.permissoes['criarAcompanhantes'] === true) return true;
  if (permissao === 'manage_users' && usuarioAdmin.permissoes['gerenciarDepartamentos'] === true) return true;
  
  // Suporte para gerenciarAcompanhantes (também permite criar acompanhantes)
  if (permissao === 'criarAcompanhantes' && usuarioAdmin.permissoes['gerenciarAcompanhantes'] === true) return true;
  if (permissao === 'gerenciarAcompanhantes' && usuarioAdmin.permissoes['gerenciarAcompanhantes'] === true) return true;
  
  return usuarioAdmin.permissoes[permissao] === true;
}

function temFilasGlobaisJS(usuario) {
  return usuario?.ativo === true && ['admin', 'super_admin', 'gestor_operacional'].includes(usuario.role);
}

function podeGerenciarAcompanhantesJS(usuario) {
  return ['admin', 'super_admin'].includes(usuario?.role) ||
    (usuario?.role === 'equipe' && usuario.email === 'recepcao.jardins@yuna.com.br');
}

function podeCriarTipoUsuarioJS(usuario, tipo) {
  if (!usuario || usuario.role === 'gestor_operacional') return false;
  if (tipo === 'gestor_operacional') return usuario.role === 'super_admin';
  if (!['admin', 'equipe', 'acompanhante'].includes(tipo)) return false;
  return usuario.role === 'super_admin' ||
    temPermissaoJS(usuario, tipo === 'acompanhante' ? 'create_acompanhantes' : 'create_users');
}

function exigirAcessoPainelJS(permitido) {
  const perfil = window.usuarioAdmin;
  if (permitido && perfil?.ativo === true && perfil.uid && perfil.uid === window.auth?.currentUser?.uid) return true;
  showToast('Erro', 'Acesso negado para este perfil.', 'error');
  return false;
}

// O Auth não consulta as regras Firestore. Revalida o operador antes de um efeito sobre outra conta.
async function autorizarGestaoContaJS(podeGerir) {
  if (!exigirAcessoPainelJS(podeGerir(window.usuarioAdmin))) return false;
  const user = window.auth.currentUser;
  const perfil = await verificarUsuarioAdminJS(user, { source: 'server' });
  return exigirAcessoPainelJS(perfil && perfil.uid === window.auth.currentUser?.uid && podeGerir(perfil));
}

// Função para filtrar solicitações por equipe
function podeVerSolicitacaoJS(usuarioAdmin, solicitacao) {
  if (!usuarioAdmin || usuarioAdmin.ativo === false) return false;
  if (temFilasGlobaisJS(usuarioAdmin)) return true;
  
  if (usuarioAdmin.isEquipe && usuarioAdmin.equipe) {
    // Usuário de equipe só vê solicitações da sua equipe
    return solicitacao.equipe === usuarioAdmin.equipe;
  }
  
  return false;
}

window.verificarUsuarioAdminJS = verificarUsuarioAdminJS;
window.temPermissaoJS = temPermissaoJS;
window.podeVerSolicitacaoJS = podeVerSolicitacaoJS;
