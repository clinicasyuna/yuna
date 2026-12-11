const { initializeApp } = require('firebase-admin/app');
const { getAuth } = require('firebase-admin/auth');
const { getFirestore } = require('firebase-admin/firestore');
const { onCall, HttpsError } = require('firebase-functions/v2/https');
const logger = require('firebase-functions/logger');

initializeApp();

exports.alterarSenhaUsuario = onCall({ region: 'southamerica-east1' }, async request => {
    if (!request.auth) throw new HttpsError('unauthenticated', 'Faça login novamente.');
    const auth = getAuth();
    const uid = request.auth.uid;
    const perfil = await getFirestore().collection('usuarios_admin').doc(uid).get();
    if (perfil.get('ativo') !== true || perfil.get('role') !== 'super_admin') {
        throw new HttpsError('permission-denied', 'Apenas super administradores ativos podem alterar senhas.');
    }
    // O callable autentica o token; esta operação também exige sessão não revogada e login recente.
    const token = request.rawRequest.get('Authorization')?.match(/^Bearer (.+)$/i)?.[1];
    if (!token) throw new HttpsError('unauthenticated', 'Faça login novamente.');
    const claims = await auth.verifyIdToken(token, true).catch(error => {
        if (['auth/id-token-revoked', 'auth/id-token-expired', 'auth/user-disabled', 'auth/user-not-found'].includes(error.code)) {
            throw new HttpsError('unauthenticated', 'Faça login novamente.');
        }
        throw error;
    });
    if (claims.uid !== uid || !claims.auth_time || Date.now() / 1000 - claims.auth_time > 300) {
        throw new HttpsError('unauthenticated', 'Faça login novamente antes de alterar uma senha.');
    }
    const { userId, email, novaSenha } = request.data || {};
    if (typeof userId !== 'string' || !userId || userId.length > 128 ||
        typeof email !== 'string' || !email || typeof novaSenha !== 'string' || novaSenha.length < 6 || novaSenha.length > 4096) {
        throw new HttpsError('invalid-argument', 'Confira a conta e a nova senha.');
    }
    try {
        const alvo = await auth.getUser(userId);
        if (!alvo.email || alvo.email.toLowerCase() !== email.toLowerCase()) {
            throw new HttpsError('failed-precondition', 'O cadastro não corresponde à conta de autenticação.');
        }
        await auth.updateUser(userId, { password: novaSenha });
    } catch (error) {
        if (error instanceof HttpsError) throw error;
        if (error.code === 'auth/user-not-found') throw new HttpsError('not-found', 'Conta não encontrada no Authentication.');
        if (error.code === 'auth/invalid-password' || error.code === 'auth/password-does-not-meet-requirements') {
            throw new HttpsError('invalid-argument', 'A nova senha não atende à política do projeto.');
        }
        logger.error('Falha ao alterar senha', { operador: uid, alvo: userId, code: error.code || 'unknown' });
        throw new HttpsError('internal', 'Não foi possível alterar a senha.');
    }
    logger.info('Senha alterada por super administrador', { operador: uid, alvo: userId });
    return { alterada: true };
});
