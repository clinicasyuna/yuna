# Manual de Utilizacao - Administrador (Portal Administrativo YUNA)

## 1. Objetivo
Este manual orienta administradores sobre operacao, governanca e controle do Portal Administrativo de Solicitacoes.

## 2. Responsabilidades do administrador
- Garantir funcionamento operacional do portal.
- Monitorar SLA e volume de solicitacoes.
- Acompanhar desempenho por equipe.
- Gerenciar cadastros e acessos conforme perfil.

## 3. Acesso
1. Acesse: https://clinicasyuna.github.io/yuna/admin/
2. Autentique com credenciais administrativas.
3. Verifique indicadores principais no dashboard.

## 4. Monitoramento do painel
Acompanhe continuamente:
- Total de solicitacoes.
- Pendentes e em andamento.
- Finalizadas no periodo.
- Qualidade da resposta (avaliacoes, quando disponivel).

## 5. Gestao de usuarios
Para cadastrar um usuario de equipe, abra **Mais opcoes > Criar Usuario** e
selecione **Usuario de Equipe**. O campo **Equipe** lista as equipes padrao e
as equipes personalizadas ativas. Se aparecer um aviso de falha na atualizacao
e a equipe desejada nao estiver na lista, nao escolha outra: verifique a
conexao e reabra o cadastro para tentar novamente.
O cadastro tambem verifica se o e-mail ja esta em uso. Se a consulta falhar,
nenhuma conta sera criada nessa tentativa.

1. Abra Gerenciar Usuarios.
2. Revise o tipo de acesso e o nivel do perfil.
3. Edite dados quando necessario.
4. Remova ou desative perfis indevidos.

### Alterar a senha de outra conta
O **Super Administrador** ativo pode definir uma nova senha em **Gerenciar
Usuarios > Editar > Alterar Senha**, inclusive para contas de Supervisor.
Para um acompanhante, use **Acompanhantes > Editar > Alterar senha da conta**.
A conta precisa existir no Firebase Authentication. Confirme o e-mail exibido
antes de prosseguir. Por seguranca, a operacao exige login feito nos ultimos
cinco minutos; se necessario, saia e entre novamente. A senha anterior deixa
de funcionar, sem excluir a conta nem enviar e-mail de recuperacao.

### Supervisor
Somente um **Super Administrador** pode criar ou atribuir este perfil. Em
**Mais opcoes > Criar Usuario**, selecione **Supervisor**. Para uma conta
existente, abra **Gerenciar Usuarios > Editar**, selecione o tipo de acesso
**Administrador** e o nivel **Supervisor**. Nao selecione um departamento.
No painel o nome exibido e **Supervisor**; no Firestore a chave desse mesmo
perfil e `gestor_operacional`, na colecao `usuarios_admin`.
Na tela de login, selecione **Supervisor** em **Tipo de Acesso** e entre com
seu e-mail e senha, sem selecionar um departamento.

- O Supervisor acompanha todas as filas, inclusive de equipes personalizadas.
  No chamado pendente pode iniciar o atendimento. Durante o atendimento pode
  pausar o SLA com motivo e retoma-lo. Pode finalizar ou cancelar um chamado
  aberto, mas nao reabrir nem excluir um chamado encerrado.
- Ao finalizar, pode informar a solucao e selecionar evidencias. O fluxo atual
  registra os metadados dos arquivos; nao faz upload do conteudo para Storage.
- Em **Relatorios**, pode consultar, imprimir e exportar solicitacoes para
  Excel. Nao tem acesso ao painel de auditoria nem pode alterar avaliacoes.
- Em **Mais opcoes > Alterar Senha**, pode trocar apenas a propria senha,
  confirmando a senha atual. Nao pode gerenciar equipes, logins ou acompanhantes
  nem iniciar a redefinicao de senha de outra pessoa pelo painel.

As regras Firestore protegem os documentos e as alteracoes de perfil. Elas nao
desativam as APIs publicas de autocadastro ou recuperacao de senha do Firebase
Authentication. Criar uma conta no Auth nao atribui o perfil Supervisor.

## 6. Governanca de solicitacoes
- Validar distribuicao adequada entre equipes.
- Cobrar atualizacao de status em tempo real.
- Garantir registro de motivo ao cancelar solicitacoes.
- Evitar chamados sem responsavel.
- Tratar gargalos recorrentes com acao corretiva.

## 7. Status padrao do fluxo
- Pendente
- Em andamento
- Finalizada
- Cancelada (com motivo registrado e visivel para o acompanhante)

## 8. Boas praticas de operacao
- Revisar chamados pendentes no inicio de cada turno.
- Definir janela de acompanhamento para urgencias.
- Registrar ocorrencias criticas no mesmo dia.
- Usar filtros para auditoria diaria e semanal.

## 9. Seguranca e conformidade
- Conceder apenas permissoes necessarias.
- Revogar acessos de usuarios desligados.
- Nao compartilhar credenciais administrativas.
- Garantir logout ao final da sessao.

## 10. Incidentes e recuperacao
Em falha de acesso ou comportamento anormal:
1. Validar conectividade e status do navegador.
2. Realizar novo login.
3. Revisar perfil e permissao do usuario impactado.
4. Acionar suporte tecnico quando necessario.

## 11. Encerramento
O uso consistente deste manual melhora rastreabilidade, tempo de resposta e qualidade do atendimento.

---
Versao: 1.2
Data: 11/12/2026
Sistema: YUNA - Manual do Administrador
