const test = require('node:test');
const assert = require('node:assert/strict');
const { createRequire } = require('node:module');
const contas = createRequire(require.resolve('../functions-contas/package.json'));
const { alterarSenhaUsuario } = contas('./index.js');
const { getAuth } = contas('firebase-admin/auth');
const { DocumentReference } = contas('firebase-admin/firestore');

function preparar(t, role = 'super_admin', ativo = true) {
    const perfil = { role, ativo };
    t.mock.method(DocumentReference.prototype, 'get', async function () {
        assert.equal(this.path, 'usuarios_admin/operador');
        return { get: campo => perfil[campo] };
    });
    const auth = getAuth();
    const claims = { uid: 'operador', auth_time: Math.floor(Date.now() / 1000) };
    t.mock.method(auth, 'verifyIdToken', async (token, revogado) => {
        assert.equal(token, 'token-ficticio');
        assert.equal(revogado, true);
        return claims;
    });
    t.mock.method(auth, 'getUser', async () => ({ email: 'supervisor@example.invalid' }));
    const atualizar = t.mock.method(auth, 'updateUser', async () => ({}));
    const pedido = { auth: { uid: 'operador' }, rawRequest: { get: () => 'Bearer token-ficticio' },
        data: { userId: 'alvo', email: 'supervisor@example.invalid', novaSenha: 'apenas-teste' } };
    return { pedido, claims, atualizar };
}

for (const [role, ativo] of [['admin', true], ['gestor_operacional', true], ['super_admin', false]]) {
    test(`nega troca direta com role ${role} e ativo ${ativo}`, async t => {
        const { pedido, atualizar } = preparar(t, role, ativo);
        await assert.rejects(alterarSenhaUsuario.run(pedido), { code: 'permission-denied' });
        assert.equal(atualizar.mock.callCount(), 0);
    });
}

test('exige login recente, identidade do alvo correspondente e confirmação do Auth', async t => {
    const { pedido, claims, atualizar } = preparar(t);
    await assert.rejects(alterarSenhaUsuario.run({ ...pedido, auth: null }), { code: 'unauthenticated' });
    claims.auth_time -= 600;
    await assert.rejects(alterarSenhaUsuario.run(pedido), { code: 'unauthenticated' });
    claims.auth_time += 600;
    await assert.rejects(alterarSenhaUsuario.run({ ...pedido, data: { ...pedido.data, email: 'outra@example.invalid' } }),
        { code: 'failed-precondition' });
    assert.equal(atualizar.mock.callCount(), 0);
    assert.deepEqual(await alterarSenhaUsuario.run(pedido), { alterada: true });
    assert.deepEqual(atualizar.mock.calls[0].arguments, ['alvo', { password: 'apenas-teste' }]);
});
