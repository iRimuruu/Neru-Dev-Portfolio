import { entrega } from './_lib/entrega.mjs';
import { loja } from './_lib/blob.mjs';

const rota = request => entrega(request, loja);
export { rota as GET, rota as HEAD, rota as POST };
