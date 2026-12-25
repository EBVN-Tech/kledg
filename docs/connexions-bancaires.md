# Connexions bancaires

Le guide d'utilisation (choisir la méthode, étapes de connexion Qonto, Revolut et Ponto, compte 512, expiration de l'accès) est sur le site : [Connecter sa banque](https://www.kledg.com/fr/docs/banque/connecter-sa-banque) ; pour Stripe, [Connecter Stripe](https://www.kledg.com/fr/docs/banque/connecter-stripe). Cette page décrit le fonctionnement technique : identifiants, données lues, règles des fournisseurs, synchronisation planifiée.

Kledg reçoit les opérations de six façons, combinables dans une même société (une connexion par fournisseur) :

| Banque | Connexion | Coût | Ce qu'il faut |
|---|---|---|---|
| Qonto | Directe (API Qonto) | Gratuit | La clé API de l'organisation |
| Revolut Business | Directe (API Revolut Business) | Gratuit, offre Grow, Scale ou Enterprise | Un accès administrateur à Revolut Business |
| Autres banques françaises | Ponto (Isabel Group) | Environ 4 € par compte et par mois, facturés par Ponto | Un compte Ponto à votre nom |
| Stripe (solde du compte de paiement) | Directe (API Stripe) | Gratuit | Une clé restreinte en lecture seule |
| HelloAsso (paiements reçus par une association) | Directe (API HelloAsso) | Gratuit | L'identifiant et le secret de l'API de l'association |
| Toute banque | Import de relevés (fichier) | Gratuit | Un export CSV, Excel, OFX ou camt.053 |

Code : `lib/banking/providers` (`qonto.ts`, `revolut`, `ponto`, `stripe`, `helloasso`), `lib/banking/stripe-setup.service.ts`, `lib/banking/helloasso-setup.service.ts`, `lib/banking/helloasso-payouts.service.ts`, `lib/banking/connections.service.ts`, `lib/banking/ponto-connection.service.ts`, `lib/banking/revolut-connection.service.ts`, `lib/banking/sync-banks.service.ts`, `lib/banking/store-synced-transactions.service.ts`, `lib/banking/sync-rules.ts` (dédoublonnage, connexion directe prioritaire, délai d'actualisation Ponto), `lib/banking/consent.ts` (expiration de l'accès), `lib/banking/credentials.ts` (chiffrement). API : `app/api/banking/*` (connexions, `ponto`, `revolut`, `revolut/authorize`, `revolut/callback`, `manual-accounts`, `accounts/sync`, `connections/[id]/refresh`). Droits : lecture `banking:read`, connexion et identifiants `banking:manage` (Administrateur), actualisation Ponto `banking:reconcile`.

Page : **Banque, Comptes bancaires, Connecter une banque**. Les identifiants (clé Qonto, clé privée et jeton Revolut, secret Ponto) sont chiffrés sur l'instance (`ENCRYPTION_KEY`, voir [Configuration](configuration.md)) (`SECRET_FIELDS` : `secretKey` Qonto et Stripe, `clientSecret` Ponto et HelloAsso, `privateKey` et `refreshToken` Revolut) et ne sont jamais réaffichés ni renvoyés par l'API. Chaque compte (IBAN) est associé à un compte comptable de banque (512) ; ses opérations s'y enregistrent. Une transaction du fournisseur n'est stockée qu'une fois par compte bancaire (unicité `bankAccountId` + `externalTransactionId`) : une synchronisation relancée ne crée rien deux fois.

## Qonto (directe)

Identifiant de l'organisation et clé secrète de l'API Qonto. Kledg lit les comptes, les opérations (avec leur statut Qonto : les opérations en attente, refusées ou annulées sont affichées mais jamais comptabilisées, par aucun chemin (`lib/banking/postable.ts`) ; une opération comptabilisée que Qonto refuse ou annule ensuite est inscrite au journal d'audit et signalée par les contrôles de la déclaration de TVA et de la clôture), les relevés et les justificatifs.

## Revolut Business (directe)

L'API Revolut Business est incluse dans les offres **Grow, Scale et Enterprise**, pas dans l'offre Basic ([offres incluant l'API](https://help.revolut.com/en-US/business/help/integrating-with-external-apps/revolut-business-api/question-using-revolut-business-api/)).

- **Générer le certificat** crée une clé privée (chiffrée sur l'instance) et un certificat X.509 public, à déclarer dans Revolut Business avec l'URL de redirection `https://<votre instance>/api/banking/revolut/callback`, à l'identique. Revolut renvoie un client ID ; **Autoriser dans Revolut** lance le consentement (lecture seule) puis revient sur le callback.
- Kledg lit les comptes en euros actifs et les opérations terminées (`completed`) ; les opérations en attente, refusées ou annulées ne sont pas importées.
- L'autorisation dure **90 jours** (règle DSP2) : Kledg prévient 14 jours puis 3 jours avant, et **Autoriser de nouveau** la renouvelle.
- Bac à sable Revolut : `REVOLUT_ENVIRONMENT=sandbox`.

Référence : [Revolut Business API](https://developer.revolut.com/docs/business/business-api).

## Stripe (directe, solde du compte de paiement)

Une **clé restreinte** (`rk_live_…`), ou l'application Stripe de l'instance quand elle en a une (voir ci-dessous). La clé est créée dans le Dashboard Stripe (Développeurs, Clés API) avec l'accès en **lecture** au solde (Balance). Kledg refuse la clé secrète du compte (`sk_live_…`), qui permet de payer et de virer : il n'a besoin que de lire. Stripe répond 401 à une clé inconnue et 403 à une clé sans le droit nécessaire ; Kledg l'explique en français ([clés restreintes](https://docs.stripe.com/keys/restricted-api-keys)). Pour importer les factures Stripe ([import Stripe](factures-et-tiers.md#import-stripe)), la même clé doit aussi lire les factures (Invoices), les clients (Customers), les paiements (Charges, PaymentIntents) et les taux de taxe (Tax Rates) ; sans ces droits, seul l'import répond 403, la synchronisation du solde continue. Pour les avoirs, elle doit aussi lire les avoirs (Credit Notes) ; sans ce droit, les factures s'importent sans leurs avoirs et l'import le dit. Pour passer les paiements sans facture (Checkout, Payment Links) avec la taxe que Stripe a calculée, elle doit aussi lire les sessions Checkout (Checkout Sessions) et les remboursements (Refunds) ; sans ce droit, ces paiements restent passés par la règle « Paiements reçus sur Stripe », et le journal le signale.

- **Le solde Stripe est un compte**, un par devise du solde (`externalAccountId` = la devise, `EUR`), sans IBAN. Son solde est celui de Stripe, fonds disponibles et en attente ensemble ([objet Balance](https://docs.stripe.com/api/balance/balance_object)).
- **Compte comptable** : 517100 « Stripe » par défaut (PCG 517 « Autres organismes financiers », classe 51 : des fonds que la société peut virer, de la trésorerie), ou 467100 « Stripe » (PCG 467 « Divers comptes débiteurs et produits à recevoir » : une créance sur Stripe), au choix à la connexion (`Integration.config.balanceAccount`). Kledg le crée dans chaque exercice ouvert et y associe le compte en euros. Un compte dans une autre devise reste sans compte comptable : Kledg ne comptabilise pas une opération en devise depuis son montant (#131).
- **Une ligne par opération** : chaque mouvement du solde ([balance transaction](https://docs.stripe.com/api/balance_transactions/object)) est une ligne à son montant brut, à son jour (heure de Paris), et ses frais sont une ligne à part (`externalTransactionId` `txn_…:fee`). Un paiement de 120 € avec 2,05 € de frais donne un crédit de 120 € et un débit de 2,05 € : le compte bouge du net, comme le solde Stripe. C'est l'enregistrement « jour par jour, opération par opération » du PCG (art. 1031-2). Une ligne est comptabilisable dès qu'elle est dans le solde, même si ses fonds sont encore « en attente » chez Stripe : la vente a eu lieu.
- **Par virement** (au choix à la connexion, `Integration.config.granularity` = `payout`, par paiement par défaut) : Kledg lit les virements automatiques créés depuis la dernière synchronisation, puis les opérations que chacun a emportées (filtre `payout` de l'API, réservé aux virements automatiques). Elles sont additionnées par type d'opération, sens et mois : une ligne pour les paiements, une pour les frais, une pour les remboursements..., plus la ligne du virement, et le compte se solde à chaque virement. C'est la « récapitulation au moins mensuelle des totaux des opérations » du PCG (art. 1031-2) : une ligne ne couvre jamais deux mois, celles d'un mois antérieur au virement sont datées du dernier jour de leur mois, et le détail (identifiant, montant, jour de chaque opération) reste dans `providerData` et dans le rapport de rapprochement des virements de Stripe. Une opération pas encore virée n'a pas de ligne. Stripe ne détaille pas un virement instantané ou manuel : la synchronisation s'arrête avec un message ([rapprochement des virements](https://docs.stripe.com/reports/payout-reconciliation)). Le mode ne se change pas sur une connexion qui a des lignes : elles seraient comptées deux fois.
- **Type d'opération** : `stripe.charge`, `stripe.refund`, `stripe.payout`, `stripe.adjustment` (litiges)…, `stripe.fee` pour les frais sur une opération et les frais de conversion, `stripe.service_fee` pour les frais des logiciels Stripe (Billing, Radar, Stripe Tax). Les règles Stripe portent sur ce type, jamais sur le libellé.
- **Règles ajoutées à la connexion** (bibliothèque, catégorie « Stripe (compte connecté) », `lib/rules-library/catalog/stripe.ts`), en priorité 10 :

| Règle | Opérations | Écriture | TVA |
|---|---|---|---|
| Paiements reçus sur Stripe | `stripe.charge`, `stripe.payment` | 706 | Collectée à 20 % (CGI art. 278), suggestion à revoir. Un paiement Checkout ou Payment Link dont Stripe a calculé la taxe est passé avant la règle, avec cette taxe ([factures et tiers](factures-et-tiers.md#paiements-sans-facture-stripe-tax)) |
| Remboursements Stripe | `stripe.refund`, `stripe.payment_refund` | 706 au débit | TVA collectée reprise, suggestion |
| Commissions Stripe | `stripe.fee` | 6278 | Aucune : services de paiement exonérés (CGI art. 261 C, 1°), facturés sans TVA |
| Frais des logiciels Stripe | `stripe.service_fee` | 6278 | Autoliquidée à 20 % (CGI art. 283, 2) |
| Virements du compte Stripe vers la banque | `stripe.payout` | 58 | Aucune |
| Virements Stripe reçus (compte Stripe connecté) | crédit bancaire « STRIPE » | 58 | Aucune |

Les frais et les virements sont appliqués sans clic (en brouillon), les ventes et les remboursements restent des suggestions : leur taux dépend de ce que la société vend. Le virement passe par 58 « Virements internes » des deux côtés (PCG art. 1215-58) : débit côté Stripe, crédit côté banque, et le 58 se solde. Une règle que la société a déjà (même nom ou mêmes conditions) est gardée et signalée : une règle « Virements Stripe » qui passe le virement en 467 passerait chaque virement deux fois, en 58 côté Stripe et en 467 côté banque. Stripe facture ses frais sans TVA aux comptes de l'Union européenne hors Irlande ([taxes sur les frais Stripe](https://support.stripe.com/questions/taxation-of-stripe-fees)).

Référence : [API Stripe, balance transactions](https://docs.stripe.com/api/balance_transactions/list).

### Connexion en un clic : l'application Stripe de l'instance (#188)

Une instance peut proposer de connecter Stripe sans clé à copier : l'utilisateur choisit son compte sur une page de Stripe et accepte des accès en lecture. Il faut pour cela une **application Stripe** à l'instance. Stripe Connect OAuth ne convient pas : une plateforme Standard doit y demander `read_write`, et seule une application Stripe obtient un accès en lecture seule, limité aux permissions de son manifeste ([OAuth de Connect](https://docs.stripe.com/connect/oauth-reference), [OAuth des applications Stripe](https://docs.stripe.com/stripe-apps/api-authentication/oauth)). Sans application, le bouton est masqué et la clé restreinte reste la seule voie. Avec une application, la clé reste proposée (« Utiliser plutôt une clé restreinte »).

**Créer l'application** (une fois, par l'exploitant de l'instance, avec la [CLI Stripe](https://docs.stripe.com/stripe-apps/create-app)) : `stripe apps create`, puis dans `stripe-app.json` :

```json
{
  "name": "Kledg",
  "stripe_api_access_type": "oauth",
  "distribution_type": "public",
  "allowed_redirect_uris": ["https://votre-instance/api/banking/stripe/callback"],
  "permissions": [
    { "permission": "balance_read", "purpose": "Lire le solde Stripe, tenu en comptabilité comme un compte." },
    { "permission": "balance_transaction_source_read", "purpose": "Lire les opérations du solde (paiements, frais, virements)." },
    { "permission": "payout_read", "purpose": "Lire les virements vers la banque." },
    { "permission": "charge_read", "purpose": "Rattacher chaque paiement à sa facture." },
    { "permission": "payment_intent_read", "purpose": "Rattacher chaque paiement à sa facture." },
    { "permission": "invoice_read", "purpose": "Importer les factures Stripe au registre des ventes." },
    { "permission": "customer_read", "purpose": "Créer les clients des factures importées." },
    { "permission": "tax_rate_read", "purpose": "Lire le taux et le pays de la TVA de chaque ligne de facture." },
    { "permission": "checkout_session_read", "purpose": "Lire la taxe que Stripe a calculée sur un paiement Checkout ou Payment Link." },
    { "permission": "credit_note_read", "purpose": "Importer les avoirs Stripe au registre des ventes." }
  ]
}
```

Le nom d'une application publique ne peut pas contenir « Stripe ». L'URI de redirection doit être exactement celle de l'instance, en HTTPS ([manifeste](https://docs.stripe.com/stripe-apps/reference/app-manifest), [permissions](https://docs.stripe.com/stripe-apps/reference/permissions)). Chargez l'application (`stripe apps upload`). Testez-la avec les liens de l'onglet **Test externe** du Dashboard, puis soumettez-la à la vérification de Stripe : les liens publics ne fonctionnent qu'une fois l'application publiée.

**Configurer l'instance** ([configuration.md](configuration.md)) :
- `STRIPE_APP_CLIENT_ID` : l'identifiant client de l'application (`ca_…`) ;
- `STRIPE_APP_SECRET_KEY` : une clé du compte développeur de l'application, qui échange les codes et renouvelle les jetons, de préférence une clé restreinte avec la permission **Connect OAuth** en écriture ;
- `STRIPE_APP_AUTHORIZE_URL` (facultatif) : le lien d'installation de test, tant que Stripe n'a pas vérifié l'application. Par défaut `https://marketplace.stripe.com/oauth/v2/authorize`, seul l'hôte `marketplace.stripe.com` est accepté.

**Le parcours** :
- `POST /api/banking/stripe/authorize` garde les choix de la connexion (compte du solde, détail) dans un `state` signé par la clé de l'instance. Ce `state` est lié à l'utilisateur, valable 10 minutes, et posé aussi dans un cookie HttpOnly du navigateur.
- Stripe renvoie vers `GET /api/banking/stripe/callback` avec le code (à usage unique, 5 minutes). Kledg l'échange sur `POST /v1/oauth/token` avec la clé du développeur.
- Les jetons sont chiffrés comme les autres identifiants (`Integration.credentials`, `auth: 'app'`) : un jeton d'accès d'une heure et un jeton de renouvellement d'un an.
- Une nouvelle connexion reçoit son compte comptable et ses règles comme avec une clé, puis la première synchronisation tourne.
- Le navigateur revient sur la page Banque (`?stripe=connected`, `denied`, `exists`, `other-account` ou `error`).

**Le renouvellement** : le jeton d'accès sert comme une clé restreinte (`Authorization: Bearer`). Kledg le renouvelle quand il expire dans moins de deux minutes. Le renouvellement remplace aussi le jeton de renouvellement, et l'ancien expire. Deux renouvellements simultanés, une synchronisation et un import de factures par exemple, enverraient donc le même jeton, et le second échouerait. Le renouvellement se fait donc sous un verrou de la ligne de l'intégration (`SELECT … FOR UPDATE`, `lib/banking/stripe-app-token.ts`) : celui qui attend relit le jeton enregistré par le premier.

**Reconnecter** : si Stripe refuse le jeton (application désinstallée, un an sans synchronisation), l'utilisateur se reconnecte depuis la connexion existante. Ses comptes et ses opérations restent. La reconnexion n'est acceptée qu'avec le même compte Stripe (`stripe_user_id`), sinon deux soldes se mêleraient. Coller une clé restreinte sur une connexion par l'application remplace ses jetons.

## HelloAsso (directe, paiements d'une association)

Réservé aux associations. La page **Connecter une banque** ne la propose qu'à elles (`components/features/banking/helloasso-connect-dialog.tsx`), et la connexion passe par `POST /api/integrations` (`provider: HELLOASSO`). `POST /api/integrations/verify` contrôle les identifiants sans rien enregistrer, avec `config.organizationSlug` et `config.cutoverDate`, et refuse la date de bascule dans les mêmes cas que la connexion (400, `{ valid: false, error }`). Un refus qui porte sur la date de bascule ajoute `field: 'cutoverDate'`, dans les deux réponses (`{ valid: false, error, field }` et `{ error, field }`) ; aucun autre refus ne le porte. Les règles de saisie, communes au serveur et à la fenêtre, sont dans `lib/banking/providers/helloasso/config.ts`.

Kledg lit les paiements avec l'identifiant et le secret de l'API de l'association ([OAuth2 client credentials](https://dev.helloasso.com/docs/getting-started), jeton de 30 minutes renouvelé une minute avant son expiration). `Integration.config` = `{ organizationSlug, cutoverDate, accounts: { membership?, event?, shop?, other? } }`. L'identifiant de l'association (minuscules, chiffres, `-` et `_`, rien d'autre : c'est un segment de l'URL appelée) est refusé autrement, avant tout appel. L'URL de l'API est `HELLOASSO_API_URL` ([configuration](configuration.md)), pour utiliser le bac à sable.

- **Un compte HelloAsso** en euros (`externalAccountId` = le slug de l'association), sans IBAN. Son solde est la somme des lignes des 12 derniers mois que HelloAsso n'a pas encore versées, remboursements réussis déduits.
- **Une ligne par élément payé** ([paiements de l'organisation](https://dev.helloasso.com/reference/get_organizations-organizationslug-payments)) : un crédit du montant `shareAmount`, au jour du paiement (heure de Paris), `externalTransactionId` `<paiement>:<élément>`. Un paiement d'un don et d'une adhésion donne deux lignes ; deux échéances d'un même élément sont deux paiements, donc deux lignes. C'est l'enregistrement « jour par jour, opération par opération » du PCG (art. 1031-2). Un élément gratuit n'est pas une opération.
- **États** ([états des paiements](https://dev.helloasso.com/docs/etats-des-paiements)) : `Authorized`, `Refunding`, `Refunded` et `Contested` donnent des lignes ; les autres, dont `Registered` (paiement hors ligne), aucune.
- **La contribution volontaire à HelloAsso** (`amountTip`) n'est pas un produit de l'association : elle n'est jamais lue.
- **Date de bascule** (`cutoverDate`) : un paiement que HelloAsso a versé avant ce jour ne donne aucune ligne de paiement, son versement a déjà été comptabilisé. La date du versement (`cashOutDate`, heure de Paris) compte, pas celle du paiement. Ses remboursements faits à partir de la bascule (heure de Paris) donnent quand même leurs lignes, que HelloAsso peut retenir sur un versement suivant : le paiement d'origine n'ayant pas de ligne, rien n'est comptabilisé, le trésorier saisit leurs lignes. Ceux faits avant la bascule sont ignorés. Elle doit tomber dans un exercice ouvert et ne pas être après aujourd'hui (jour de Paris) à la connexion (400) : un don lu avant d'être versé, puis versé avant une bascule à venir, serait comptabilisé une seconde fois avec son versement. Elle ne change plus dès qu'une ligne HelloAsso est enregistrée (409), même après une déconnexion (`BankAccount.providerData.cutoverDate`).
- **Bascule et versements** (`lib/banking/helloasso-cutover.service.ts`) : la date n'est acceptée que si chaque paiement est compté une seule fois. Les virements HelloAsso sont les crédits des autres comptes bancaires dont le libellé contient « helloasso ». La connexion est refusée (409) quand :
  - un virement daté de la bascule ou après est déjà rapproché : ses dons seraient comptés une seconde fois. Le message donne la date du dernier et demande une bascule postérieure ;
  - un versement fait dans les 10 jours avant la bascule n'a pas son virement : ses paiements seraient ignorés alors que son virement solderait 467100. Le message donne la date du versement et demande de la choisir, ou un jour postérieur à la réception. Les versements des 20 jours avant la bascule prennent chacun, dans l'ordre des dates, le premier virement libre reçu entre leur jour et 10 jours après, et avant la bascule, sans comparer les montants (un versement peut retenir un remboursement) : le virement d'un versement plus ancien ne compte pas pour un autre, et un versement de plus de 10 jours sans virement est ignoré (son virement peut manquer dans Kledg). Un versement est l'ensemble des paiements d'un même `idCashOut` (à défaut, d'un même jour de versement), lus sur les 12 mois avant la bascule. Un virement refusé, annulé ou en attente n'est pas reçu.
  Quand HelloAsso ne peut pas être lu, la connexion est refusée et rien n'est créé. Une reconnexion avec la date déjà figée ne refait aucun de ces contrôles.
- **Type d'opération** : `helloasso.donation` (dons, ponctuels ou mensuels), `helloasso.membership` (adhésions), `helloasso.event` (billetterie), `helloasso.shop` (boutique), `helloasso.other` (le reste) ; `helloasso.refund` et `helloasso.partial_refund` pour les remboursements, au débit ([associations](associations.md), « Dons »). Aucune adresse e-mail n'est conservée.
- **Période lue** : HelloAsso filtre sur la date du paiement, et un paiement d'avant la bascule peut être versé après elle. Tant qu'aucune lecture de la connexion (nouvelle ou renouvelée) n'a réussi : les paiements datés depuis 12 mois avant la date de bascule. Ensuite : les paiements datés depuis 12 mois avant la dernière lecture réussie du compte, ou plus tôt si la fenêtre de synchronisation (`SYNC_MAX_DAYS`) remonte plus loin (`lib/integrations/sync.ts`). Une synchronisation en échec ne déplace pas ce point de départ : un remboursement fait pendant une interruption est lu à la reprise. Un remboursement peut ainsi arriver des mois après son paiement ; fait plus de 12 mois après lui, il peut ne pas être lu. La vérification de l'état de la connexion lit 90 jours. Toutes les pages (`continuationToken`, jusqu'à une page vide). Une réponse sans les champs attendus interrompt la synchronisation sans rien enregistrer.

**Remplacer la clé API** (secret renouvelé, nouveau client) sans déconnecter : « Mettre à jour les identifiants » dans le panneau Connexions bancaires (`components/features/banking/helloasso-credentials-dialog.tsx`), soit `PUT /api/integrations/[id]` avec `credentials.clientId` et `credentials.clientSecret` (droit `banking:manage`). Le nouveau couple est contrôlé auprès de HelloAsso, pour l'association de la connexion, avant d'être enregistré ; un secret vide garde celui enregistré ; un refus ne change rien. Le slug de l'association et la date de bascule ne changent pas, les opérations déjà lues en dépendent : la route ne lit aucun réglage. `GET /api/integrations/[id]/credentials` les renvoie dans `helloasso` (`null` pour les autres fournisseurs, ou quand ils sont illisibles), jamais le secret.

### Mise en place à la connexion (`lib/banking/helloasso-setup.service.ts`)

La connexion, la ligne que liste la page Banque, le compte HelloAsso et les règles sont créés dans une seule transaction (`connectHelloAsso`, `lib/integrations/create-integration.service.ts`) : un échec n'enregistre rien et la même demande peut être renvoyée. La connexion est ainsi listée avant la première synchronisation.

- **Compte HelloAsso** `467100` « HelloAsso » (PCG 467 « Divers comptes débiteurs et produits à recevoir ») dans chaque exercice ouvert, ou le code libre suivant s'il porte un autre libellé. La synchronisation y associe le compte HelloAsso, et elle seule : ce compte comptable ne se change pas. Tout autre compte, vide compris, est refusé (409) par `PUT /api/banking/accounts/[id]` comme par l'outil MCP `manage_bank_accounts`, avant tout changement ; la page Banque l'affiche sans liste de choix.
- **Règles** automatiques (priorité 20, journal BQ, crédits, `operationType` égal à `helloasso.<type>`), créées une fois : les dons en `75411` avec la source `helloasso` (ANC 2018-06, art. 320-2), les autres types sur le compte donné dans `config.accounts`, sans source. Un type sans compte n'a pas de règle : ses lignes attendent le trésorier. Elles ne portent pas de TVA.
- **Reconnexion avec un autre compte** : le compte choisi pour un type remplace celui de sa règle, les écritures existantes ne changent pas. Un type laissé vide garde sa règle. Une règle à qui le trésorier a donné plusieurs lignes est laissée telle quelle et citée dans `helloasso.rules.kept` (de même quand plusieurs règles visent le type et qu'aucune ne porte le nom donné par Kledg, ou quand la règle de ce nom n'a plus de condition sur le type et qu'aucune autre ne le vise).

### Suppression d'une ligne HelloAsso (`lib/transactions/bulk-transactions.service.ts`)

Une ligne du compte HelloAsso ne se supprime pas, rapprochée ou non, ni depuis la page Transactions ni par l'outil MCP `delete_bank_transactions` : la synchronisation relit au moins 12 mois de paiements, la ligne reviendrait et une règle pourrait comptabiliser une seconde fois un don saisi à la main. Le refus porte sur la ligne seule, les autres lignes du lot sont supprimées. Un paiement déjà comptabilisé se rapproche avec son écriture, ou se marque rapproché sans écriture : aucune règle ne s'applique plus à lui. Les autres comptes bancaires gardent la suppression des lignes non rapprochées.

### Versements reçus en banque (`lib/banking/helloasso-payouts.service.ts`)

Un versement est un crédit d'un autre compte bancaire dont le libellé contient « helloasso », daté de la bascule ou après. Ses dons sont déjà comptabilisés un par un : avant les règles, le rafraîchissement le passe en brouillon **débit banque, crédit 467100**, quel que soit son montant et sans source de don. Aucune règle ne le comptabilise, avec ou sans source de don : « Synchroniser la banque » ne lui en applique aucune, « Appliquer les règles » (et `run_rules`) le laisse à rapprocher et le compte comme ignoré, une règle appliquée à la main est refusée (409), et la fenêtre de rapprochement ne lui propose ni règle ni reprise d'une écriture précédente. Une règle de don gardée par un rapprochement avec lignes saisies (fenêtre, API) est aussi refusée (409) ; les lignes saisies sans elle restent possibles. Le message du refus indique que « Synchroniser la banque » comptabilise le versement une fois les paiements HelloAsso lus. Un versement impossible à comptabiliser est rapporté dans le résultat du rafraîchissement ; celui d'un exercice clôturé est laissé en l'état. Avant la bascule, rien ne change.

- **Avant la première lecture réussie** d'une connexion (nouvelle ou renouvelée, `BankAccount.lastSyncedAt` du compte HelloAsso), aucun versement n'est comptabilisé, ni en 467100 ni en 75411 : il reste à rapprocher, sans échec rapporté, et aucune règle ne s'applique à lui. Le premier rafraîchissement qui lit HelloAsso enregistre les paiements et solde ces versements.
- **Après une déconnexion**, les versements restent soldés sur 467100 (et refusés à toute règle) si des lignes HelloAsso sont enregistrées ou si la dernière connexion a réussi une lecture. Sinon ils sont traités comme si HelloAsso n'avait jamais été connecté (règle « Versements HelloAsso »).

### Lettrage des versements (`lib/banking/helloasso-lettering.service.ts`)

Chaque versement est rapproché des paiements qu'il contient et lettré avec eux sur 467100. C'est la dernière étape du rafraîchissement, après les règles ; la tâche planifiée ne la fait pas. Les règles de lettrage sont celles de [Lettrage et tiers](lettrage-et-tiers.md) : un groupe équilibré, entre écritures validées d'un seul exercice, lettré en entier ou pas du tout, avec le code et la date que le FEC reprend (`EcritureLet`, `DateLet`, LPF art. A47 A-1). Aucun écart n'est passé en perte ou en produit.

- **Lecture** : avec une connexion active et sans suspension de la synchronisation, les paiements des 12 derniers mois donnent les versements (`idCashOut`, jour de `cashOutDate` à Paris). Chaque versement inconnu, daté de la bascule ou après, est enregistré (`HelloAssoPayout`) avec les lignes de son [export](https://dev.helloasso.com/reference/get_organizations-organizationslug-cash-out-cashoutid-export) : `paymentId`, `credit`, `debit` en euros, sans donnée du payeur. Son montant est la différence des crédits et des débits. Un export illisible ou vide est relu au rafraîchissement suivant. Un paiement versé sans `idCashOut` n'a pas d'export : ses lignes restent non lettrées. Quand HelloAsso ne peut pas être lu, les versements déjà enregistrés sont quand même lettrés.
- **Virement** : le seul crédit bancaire HelloAsso, comptabilisable, du même montant, daté du jour du versement à 10 jours après, qu'aucun autre versement n'a pris. Deux crédits possibles pour un versement, ou un même crédit seul possible pour deux versements, ne sont jamais départagés.
- **Groupe** : les lignes 467100 des écritures des paiements que l'export crédite et des remboursements qu'il débite (retrouvées par `paymentId`), et celle du virement. Chaque paiement et chaque remboursement doit être comptabilisé pour le montant de l'export. Un paiement déjà lettré avec sa seule contrepassation reste à part.
- **Une seule fois** : `letteredAt` et le virement sont enregistrés dans la transaction du lettrage. Un lettrage retiré à la main n'est pas refait. Un versement déjà lettré à la main est laissé tel quel.
- **Paiement remboursé avant tout versement** : un remboursement total d'un paiement sans `cashOutDate`, absent de tout versement enregistré, est lettré avec sa contrepassation une fois les deux écritures validées. Rien n'est mémorisé : un code retiré à la main est remis au rafraîchissement suivant.

`GET /api/banking/helloasso/payouts?companyId=` (droit `banking:read`, outil MCP `list_helloasso_payouts`) renvoie les 100 versements les plus récents avec `expected` (montant versé par HelloAsso), `booked` (montant des écritures de ses paiements), `received` (montant reçu en banque, nul s'il est inconnu) et `status`, calculé à la lecture. La lecture n'écrit rien : tant que le compte HelloAsso n'est associé à aucun compte comptable, rien n'est rapproché et les versements sont `to_check`.

| `status` | Sens |
| --- | --- |
| `lettered` | Les paiements et le virement portent le même code, posé par Kledg ou à la main, quelle que soit la date du virement (sur deux exercices, seuls ceux de l'exercice du virement, voir `cross_year`). Un versement lettré par Kledg le reste tant que son virement et l'un de ses paiements partagent le code, même si un second remboursement partiel est comptabilisé ensuite |
| `waiting_transfer` | Aucun crédit en banque à rapprocher dans les 10 jours (plusieurs versements lettrés sous un seul code : voir `cross_year`) |
| `waiting_validation` | Écriture à valider, virement à comptabiliser, ou groupe prêt que le prochain rafraîchissement lettre |
| `cross_year` | Le groupe chevauche deux exercices : l'à-nouveau porte le solde, le trésorier lettre à la main. Il devient ensuite `lettered` quand un seul virement de son montant, reçu dans les 10 jours, porte un code que portent aussi tous ses paiements de l'exercice du virement. Kledg n'écrit rien pour ce versement et ne vérifie pas quelle écriture du nouvel exercice sert d'à-nouveau. Deux virements qui conviennent, ou un virement qui peut aussi être celui d'un autre versement (y compris incomplet, ou dont un paiement de l'exercice du virement reste à lettrer) : `to_check`. Plusieurs versements lettrés sous un seul code (une ligne d'à-nouveau en porte plusieurs) : Kledg ne sait pas ce qui revient à chacun. Celui qu'il ne peut pas lire comme `lettered` reste `cross_year` ou passe `to_check`, jamais `waiting_transfer`, dès qu'un crédit de son montant, reçu dans les 10 jours, est lettré dans un exercice postérieur à l'un de ses paiements, sauf si ce crédit, seul sous son code, est le virement d'un autre versement |
| `to_check` | Paiement ou remboursement non comptabilisé, autre montant, deux virements possibles, paiement lettré sans le virement (avec sa seule contrepassation), lettrage retiré ou exercice clôturé |

## Autre banque : Ponto

Pour les banques sans connexion directe, Kledg passe par [Ponto](https://myponto.com), agrégateur agréé du groupe Isabel. Le compte Ponto est celui de l'utilisateur (aucun contrat avec Kledg), avec une **intégration personnalisée** (custom integration) ayant accès aux comptes ; Kledg reçoit son identifiant client et son secret client. La liste des banques vient de Ponto, avec un niveau de maturité : stable, bêta ou expérimental.

- Ponto actualise les comptes auprès de la banque quatre fois par jour ; la synchronisation de Kledg lit ces données.
- Le bouton **Actualiser** demande à Ponto d'interroger la banque tout de suite. Les conditions de Ponto l'autorisent seulement quand l'utilisateur est présent, avec son adresse IP réelle, et au plus toutes les 5 minutes par compte (`PONTO_REFRESH_INTERVAL_MS`) : Kledg applique ces règles. La tâche planifiée ne le fait jamais.
- Seules les opérations comptabilisées par la banque sont importées. Ponto précise que les opérations en attente ne doivent pas servir à la comptabilité.
- L'accès à la banque dure 90 ou 180 jours selon la banque. Kledg prévient 14 jours puis 3 jours avant (`CONSENT_WARNING_DAYS`, `CONSENT_URGENT_DAYS`, date `authorizationExpirationExpectedAt` de Ponto) ; une fois expiré, le compte apparaît « à jour jusqu'au » la date d'expiration jusqu'au renouvellement dans Ponto.

Si le même IBAN est relié à la fois en direct (Qonto ou Revolut) et via Ponto, Kledg garde la connexion directe : le compte Ponto pointe vers le compte direct (`supersededById`), apparaît « Synchronisé via Qonto » et n'importe plus rien.

Références : [intégrations personnalisées Ponto](https://documentation.myponto.com/custom-integrations), [API Ponto](https://documentation.myponto.com/api).

## Banque sans connexion : import de relevés

Un compte ajouté par **Ajouter un compte bancaire** (nom, IBAN facultatif, compte comptable 512) reçoit ses opérations par import. Voir [Importer un relevé bancaire](importer-un-releve-bancaire.md).

## Synchronisation planifiée

`GET /api/cron/sync-banks` synchronise chaque jour toutes les connexions actives (Qonto, Revolut, Ponto, Stripe, HelloAsso), avec l'en-tête `Authorization: Bearer $CRON_SECRET`. Sur Vercel, `vercel.json` la planifie déjà. L'ancien chemin `/api/cron/sync-qonto` reste valable.

### Société en lecture seule

Une société archivée, ou que la politique de l'instance met en lecture seule (abonnement impayé ou contrat terminé sur une offre hébergée), ne reçoit plus d'opérations : la synchronisation quotidienne la saute, et la synchronisation manuelle, la connexion d'une banque et l'outil MCP `sync_bank_data` n'appellent pas la banque. La page **Comptes bancaires** affiche « Synchronisation bancaire suspendue » avec la raison, et `get_bank_sync_status` la donne dans `syncPaused`. Rien n'est enregistré pendant la pause : la date de dernière synchronisation reste celle d'avant. Dès que la société redevient modifiable, la synchronisation reprend d'elle-même et lit les opérations depuis cette date, si bien que la période suspendue est rattrapée (dans la limite de l'historique que la banque met à disposition). Code : `lib/banking/sync-pause.ts`.

Kledg n'est affilié ni à Qonto, ni à Revolut, ni à Isabel Group (Ponto), ni à Stripe, ni à HelloAsso. Ce sont des marques de leurs titulaires respectifs.
