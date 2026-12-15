# Comptes utilisateurs et synchronisation multi-tablettes VTB (Android)

## Décisions fonctionnelles validées

- Un même compte agent peut être utilisé sur plusieurs tablettes.
- Par défaut, un agent ne consulte que les visites dont il est propriétaire.
- La synchronisation est automatique dès qu'une connexion Internet est disponible.
- L'export vers le SI Patrimoine se fait par fichier ; aucune intégration API Patrimoine n'est prévue à ce stade.
- La PWA / version Web reste inchangée. Les comptes et la synchronisation sont réservés à l'APK Android.
- SQLite reste la base locale de référence pour l'APK et doit permettre de travailler hors connexion.

## État de départ

Le chantier SQLite est isolé dans la PR #3 et utilise un bridge Android injecté uniquement dans le dossier généré `www/`. Il ne faut pas modifier `index.html`, `js/app.js`, `service-worker.js` ni le workflow de déploiement Pages pour ajouter les fonctions Android.

La PR #3 doit être validée sur une tablette avant toute fusion : installer l'APK release signé par-dessus l'application existante, sans désinstaller, puis vérifier la migration des visites, photos, plans et annotations. Ne pas supprimer l'ancienne base IndexedDB avant validation.

## Architecture cible

### Sur chaque tablette Android

- SQLite local : visites, référentiel nécessaire à l'application, photos, plans, annotations et métadonnées de synchronisation.
- Session du compte courant : identifiant utilisateur, jetons de session protégés par le stockage sécurisé Android (Keystore), jamais de mot de passe en clair.
- File d'attente locale des changements (« outbox ») : opérations à envoyer, statut, date, nombre de tentatives et identifiant idempotent.
- Curseur de dernière synchronisation et état par visite.
- Fonctionnement complet hors connexion ; aucune opération de synchronisation ne doit bloquer la saisie ou la consultation locale.

### Services distants envisagés (Cloudflare, sous réserve d'autorisation)

- Workers : API HTTPS, contrôle d'accès, authentification et orchestration de synchronisation.
- D1 : comptes, rôles, métadonnées des visites, versions, propriétaires et journal de synchronisation.
- R2 : photos, plans et autres fichiers binaires.
- Le stockage local SQLite reste utilisable même si le service distant est indisponible.

Aucun secret, jeton, mot de passe, photo ou donnée réelle de visite ne doit être commité dans GitHub. GitHub héberge uniquement le code et les migrations versionnées.

## Comptes et autorisations

### Rôles initiaux

- Administrateur : crée, désactive et réinitialise les comptes agents ; consulte l'état technique des synchronisations. Le rôle administrateur ne donne pas automatiquement accès au contenu des visites privées.
- Agent : crée et modifie ses visites ; consulte uniquement ses propres visites.

Les visites sont rattachées à un identifiant utilisateur stable côté serveur. Un changement de tablette ne crée pas un nouvel utilisateur : la connexion au même compte retrouve les visites qui lui appartiennent.

### Règles de sécurité obligatoires

- Le serveur détermine l'utilisateur depuis la session authentifiée ; il ne fait jamais confiance à un `owner_user_id` fourni librement par l'application.
- Chaque lecture, modification, suppression, téléchargement de photo et export distant vérifie côté serveur que la visite appartient à l'utilisateur authentifié.
- Un agent ne peut ni changer le propriétaire d'une visite ni consulter les identifiants d'autres agents.
- Les mots de passe ne sont jamais stockés en clair. Le mécanisme de hachage, la récupération de compte et les règles de session seront définis avant l'implémentation.
- Les comptes désactivés ne peuvent plus ouvrir de nouvelle session ni synchroniser.
- Les journaux techniques ne doivent pas contenir de photos, de contenu de visite, de mots de passe ou de jetons.

## Synchronisation automatique

1. Toute modification locale validée dans SQLite marque la visite comme « à synchroniser » et ajoute une opération dans l'outbox.
2. Un moteur Android tente la synchronisation lorsque le réseau est disponible, à la reprise de l'application et après une modification locale. Les tentatives sont limitées et temporisées en cas d'échec.
3. Le serveur vérifie la session, le propriétaire de la visite et l'identifiant idempotent de l'opération.
4. Les métadonnées et les fichiers sont transférés de façon séparée ; les fichiers volumineux peuvent être envoyés en plusieurs étapes.
5. Le serveur confirme chaque opération ; l'APK ne marque une donnée comme synchronisée qu'après confirmation.
6. Sur une nouvelle tablette, après connexion, l'application récupère uniquement les visites appartenant à ce compte, puis les photos et plans associés.

### Conflits et intégrité

- Chaque visite possède un identifiant UUID stable, une version distante et une date de modification.
- Ne jamais appliquer une stratégie « dernier horodatage gagne » sans contrôle : l'horloge d'une tablette peut être fausse.
- Si une visite a été modifiée sur deux tablettes depuis la même version, le serveur signale un conflit. La première version doit être conservée et l'autre proposée pour comparaison/résolution ; aucune donnée ne doit être écrasée silencieusement.
- Les opérations de synchronisation sont idempotentes et peuvent être rejouées après une coupure réseau.
- La suppression distante utilise d'abord un marqueur de suppression synchronisé (tombstone), pas une suppression immédiate qui pourrait faire réapparaître la visite depuis une autre tablette.

## Export vers Patrimoine

- L'export est une action explicite de l'agent, pas un envoi automatique vers le SI Patrimoine.
- Le format exact (CSV, XLSX, XML ou autre) doit être confirmé avec les responsables du SI Patrimoine.
- L'export doit respecter le périmètre des visites appartenant à l'agent connecté, sauf règle métier ultérieure explicitement validée.
- Prévoir un récapitulatif avant génération, un fichier daté, une validation du contenu et une trace locale de l'export.
- Ne pas inclure de secrets ni de données d'autres agents.

## Conditions préalables avant d'activer Cloudflare

L'utilisation de Cloudflare pour des données professionnelles de la Ville de Paris n'est pas considérée comme autorisée par défaut. Avant d'envoyer la moindre donnée réelle, obtenir l'accord de la DSI / du responsable sécurité et vérifier les exigences applicables (classification des données, RGPD, localisation, sous-traitance, rétention, sauvegardes, gestion des incidents et contrôle d'accès).

Tant que cet accord n'est pas obtenu :
- ne pas déployer l'API en production ;
- ne pas créer de comptes réels ;
- ne pas envoyer de visites, photos ou référentiels réels ;
- limiter les tests à des données fictives et à un environnement de développement.

## Plan de réalisation

### Étape 0 — Validation du socle SQLite
- Tester l'installation de la release signée par-dessus l'application existante sans désinstallation.
- Vérifier les visites, photos, plans, annotations, modifications, réouverture et export JSON.
- Corriger tout défaut de migration avant de poursuivre.

### Étape 1 — Préparer le modèle local Android
- Ajouter un identifiant UUID stable aux visites qui n'en possèdent pas.
- Ajouter les champs de propriétaire et de synchronisation sans modifier le format de la PWA.
- Ajouter les tables SQLite dédiées aux comptes locaux/session et à l'outbox.
- Prévoir une migration de schéma SQLite versionnée et non destructive.

### Étape 2 — Développer l'API et les comptes sur environnement fictif
- Définir le contrat API et les migrations D1.
- Implémenter création/désactivation de comptes, connexion, renouvellement/révocation de session.
- Appliquer les contrôles d'accès côté serveur à chaque endpoint.
- Utiliser uniquement des comptes et visites fictifs.

### Étape 3 — Synchronisation multi-tablettes
- Implémenter outbox, reprise réseau, idempotence, téléchargement des visites du compte et médias R2.
- Tester les coupures réseau, doublons, changement de tablette et conflits.
- Afficher un état compréhensible : à synchroniser, synchronisation en cours, synchronisé, échec.

### Étape 4 — Export Patrimoine
- Obtenir le format d'import officiel.
- Produire le fichier attendu et vérifier son import avec un jeu de données de test approuvé.

### Étape 5 — Validation et déploiement
- Revue sécurité et autorisation formelle de l'hébergement.
- Tests sur plusieurs tablettes.
- Déploiement progressif et procédure de sauvegarde/restauration.

## Hors périmètre explicite

- Aucun changement de comportement ou de stockage dans la PWA.
- Aucune visibilité globale des visites par les agents.
- Aucun accès automatique de l'administrateur au contenu des visites privées.
- Aucun transfert de données professionnelles vers GitHub.
- Aucune transmission directe à Patrimoine par API à ce stade.
