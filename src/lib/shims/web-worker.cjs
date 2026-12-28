// Sostituisce @eshaz/web-worker (dipendenza di ogg-opus-decoder): la versione per Node
// fa un import dinamico che Turbopack non sa risolvere. I vocali si decodificano solo
// nel browser, dove Worker esiste già.
module.exports = globalThis.Worker;
