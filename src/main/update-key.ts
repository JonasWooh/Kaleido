/**
 * The public half of the key that signs code bundles (Ed25519, SPKI DER in base64). Made by scripts/update-key.mjs;
 * the private half is on the publisher's machine and nowhere in this repository. Part of the start-up entry: a new key
 * is a new runtime, and the release that carries it has to be installed as a whole package.
 */
export const UPDATE_PUBLIC_KEY = 'MCowBQYDK2VwAyEAPVc+MdeKtt3Ex3OSDzQTQwYR0MINJ2Ylkh4wO1YpPro='
