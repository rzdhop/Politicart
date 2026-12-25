# Politikart — plan directeur d'amélioration

Document rédigé le 24 décembre 2026 à partir de quinze rapports de revue et de recherche (sécurité, architecture serveur, rendu, chargement, gameplay, front-end, trois sessions de test en jeu, mesures d'exécution, moteurs, techniques de rendu, techniques de chargement, hébergement et netcode, direction artistique des circuits). Les rapports sont la seule source de ce plan : chaque chiffre vient d'un rapport, cité entre crochets par son numéro (par exemple [R05] pour le rapport 05).

Trois statuts sont utilisés partout :

- **Fait** : déjà commité sur la branche.
- **En cours** : commencé, pas terminé. Les cinq chantiers d'implémentation lancés avec la revue sont fusionnés dans la branche depuis le 25 décembre 2026 ; leurs lignes sont passées à « Fait », et leurs résultats mesurés sont au § 1.4.
- **À faire** : identifié par les rapports, pas commencé.

Avertissement sur les mesures, valable pour tout le document : la machine de test n'avait pas de carte graphique. Le rendu WebGL passait par un GPU logiciel (SwiftShader), sur une machine partagée et très chargée (charge moyenne de 30 à 55 sur 4 cœurs). **Aucun rapport ne donne d'images par seconde, de temps GPU ni de temps de compilation de shaders valables sur un vrai appareil.** Ce qui est fiable : les comptages (appels de dessin, triangles, octets, programmes), le temps JavaScript du fil principal, la mémoire, le coût CPU du serveur, les tailles de fichiers et les temps réseau sous bridage. Les gains annoncés pour le rendu sont donc des estimations tirées de comptages, pas des temps mesurés [R03, R10].

---

## 1. Résumé en une page

### 1.1 Les dix conclusions principales

1. **Rester sur Three.js et le mettre à jour sur place.** Le jeu tourne sur la version r128 (avril 2021), soit 60 versions de retard sur la r188 du 21 décembre 2026. Le rapport moteurs note cinq options sur 500 : mise à jour sur place 445, rester en r128 365, Babylon.js 290, PlayCanvas 270, Godot ou Unity 200. Seuls 6 des 132 noms `THREE.*` utilisés ont disparu, et 1 089 tests moteur sur 1 155 passent en r188 sans toucher au code. Un portage vers un autre moteur coûterait 4 à 6 mois et doublerait ou triplerait le téléchargement [R11].
2. **Le serveur gratuit Render ne tient qu'une course à la fois.** Sous une émulation de l'offre gratuite (0,1 CPU, 512 Mo), une course est jouable mais saccade déjà, deux saturent le quota, trois tournent à 79 % de la vitesse réelle. Une course coûte 36 à 65 ms de CPU par seconde et 55 à 95 Mo de mémoire [R02, R10]. Le serveur n'a besoin d'aucune carte graphique : il ne fait que simuler la physique, tout le rendu est dans le navigateur du joueur [R02, R13, R14].
3. **La limite la plus dure de Render gratuit est la bande passante, pas le CPU.** L'offre inclut 5 Go par mois. À 45 kB/s par joueur, cela fait environ 31 heures-joueur par mois avant de compter les fichiers statiques ; sans carte bancaire, le service est suspendu pour le reste du mois [R14]. Des instantanés binaires compressés diviseraient ce débit par 5 à 10 [R02, R14].
4. **La minute blanche au réveil du serveur se supprime sans payer.** Aujourd'hui la page elle-même est servie par l'instance endormie, donc rien ne s'affiche pendant environ une minute. Servir le client depuis un réseau de diffusion (Cloudflare) rend le titre et le mode solo disponibles tout de suite ; seul le multijoueur attend [R02, R04, R13, R14].
5. **Le chargement est déjà léger en octets (479 kB), le problème est le processeur.** 87 kB de polices étaient encodées dans la feuille de style et bloquaient le premier affichage (prototype mesuré : premier affichage 3,6 s → 0,8 s en 4G lente). Environ 44 programmes de shaders sont liés de façon synchrone avant la première image de course, et la construction d'un circuit occupe le fil principal [R04, R10, R13]. Ces points sont en cours d'intégration pour la partie configuration de build.
6. **Le cœur du gameplay ne récompense pas le pilotage.** La boucle dérapage / mini-turbo existe dans le code mais les circuits n'ont pas de virages où elle tient : sur 250 courses simulées, l'IA n'a dérapé à aucun moment. La vitesse de pointe décide de tout (corrélation de −0,96 avec la place moyenne) ; deux candidats gagnent 52 à 55 % des courses à six, deux ne gagnent jamais [R05, R07].
7. **Trop de malus inévitables.** Un kart est sonné environ 8 fois par course de deux minutes et subit environ 17 effets hostiles, la plupart des pouvoirs globaux sans parade. Tous les coups coûtent à peu près la même chose (0,9 à 1,4 s) [R05, R07].
8. **Des bogues de course visibles, en cours de correction.** Des karts IA restent coincés dans les chicanes dans 24 % des courses simulées (52 % sur Montmartre) ; le solo dépend de la fréquence d'affichage (jusqu'à 7 % d'écart de temps entre 20 et 240 Hz) ; la marche arrière ne fonctionne pas en descente ; les murs retirent 76 % de la vitesse sur un simple frottement [R05, R07].
9. **L'économie a deux trous.** Les pièces de montée de niveau ne sont pas plafonnées : un script qui envoie de faux résultats solo obtient environ 15 000 pièces la première heure malgré le plafond de 1 500 par jour. À l'inverse, les cinq traînées ne s'obtiennent qu'en Politibox à 0,125 % chacune, soit environ 1 800 boîtes pour les avoir toutes [R01, R05, R08].
10. **Les circuits ne montrent pas leurs monuments.** Depuis l'agrandissement des tracés, le palais de l'Élysée n'apparaît dans aucune des 16 vues de pilote d'un tour, le Sacré-Cœur dans une seule ; Élysée et Bourbon sont visuellement le même couloir ; la rive ouest de Marseille est cassée (mer et terrain s'interpénètrent) [R15].

### 1.2 Décisions à prendre par le propriétaire

Chaque décision donne l'option recommandée et ce que coûte un refus.

| N° | Décision | Option recommandée | Coût d'un refus |
|---|---|---|---|
| D1 | **Moteur : feu vert pour la montée Three.js r128 → r188 sur place** | Oui, en deux sauts (r151 puis r188), en gardant `WebGLRenderer` et l'apparence actuelle par un mode de compatibilité ; 2 à 3 semaines pour la montée proprement dite, puis le réglage des couleurs et des lumières. Le moteur WebGPU reste une option ultérieure derrière un interrupteur [R11]. | Pas de compilation de shaders asynchrone (les gels de 0,5 à 3 s estimés au titre et au départ restent), pas de `BatchedMesh`, pas d'ombres en cascade ; le retard grandit d'une version toutes les 7 à 11 semaines et chaque version rend la sortie plus chère [R04, R11]. |
| D2 | **Hébergement maintenant : séparer le client statique** | Rester sur Render gratuit pour l'API et le WebSocket, et servir le client depuis Cloudflare sur un nom de domaine personnalisé, avec un seul nom d'hôte (pas de CORS). Il faut accepter d'acheter ou d'utiliser un domaine, et gérer le changement d'origine (les sessions sont dans `localStorage`, propre à chaque origine : garder l'ancienne adresse en redirection) [R13, R14]. | La page reste blanche environ une minute à chaque réveil ; chaque fichier sort du serveur à 0,1 CPU à Francfort sans cache en bordure ; les fichiers statiques consomment les 5 Go mensuels [R13, R14]. |
| D3 | **Hébergement quand le jeu grandit : serveur personnel 24 Go, VPS ou Render payant** | D'abord identifier la machine (`lscpu`, emplacement, adresse publique, débit montant). Si elle est en France ou en Europe avec un débit montant suffisant : y migrer le serveur (Docker Compose, Caddy, tunnel Cloudflare), en gardant Render en secours. Sinon : OVH VPS-1 (à partir de 3,81 € par mois, France) ou Render Starter (7 $ par mois) [R02, R14]. | On reste à une course jouable à la fois, deux dégradées, avec arrêt au bout de 15 minutes et le plafond de 5 Go [R02, R14]. |
| D4 | **Pings de maintien en éveil contre la mise en veille de Render** | Oui, mais limités aux heures de jeu (par exemple 8 h – 1 h, heure de Paris) par un moniteur externe (UptimeRobot ou cron-job.org). C'est une zone grise : la documentation de Render ne l'interdit pas, mais son équipe a parlé d'abus ; un service éveillé tout le mois consomme 744 des 750 heures gratuites [R02, R13, R14]. | Le multijoueur attend environ une minute après 15 minutes d'inactivité. Avec D2, le solo n'est plus touché, donc le refus devient supportable. |
| D5 | **Service worker (cache hors ligne du client)** | Oui, avec un interrupteur d'arrêt (un `sw.js` qui se désinscrit) et une vérification de version de protocole qui force le rechargement. Gain mesuré sur prototype en 4G lente : premier affichage d'une visite de retour −550 ms, titre −390 ms, et le titre s'affiche même serveur éteint [R04]. | Les visites de retour dépendent toujours du réseau et de l'hôte. Le risque accepté en disant oui : une visite avec un client périmé après un déploiement, et un client ancien face à un serveur récent si la vérification de version est oubliée [R04, R13]. |
| D6 | **Équilibrage des statistiques des candidats** | Resserrer la vitesse de pointe entre 0,97 et 1,04 (au lieu de 0,88 à 1,15), reporter les différences sur l'accélération, la tenue de route, le poids et une durée de mini-turbo propre à chaque candidat ; cible : chaque candidat entre 8 % et 28 % de victoires dans les simulations [R05]. L'Atelier (curseurs de statistiques, en cours) donnera l'outil. | Les candidats les plus chers restent strictement plus rapides : la boutique se lit comme un « payer pour gagner », un candidat de départ et le premier déblocage restent parmi les trois pires [R05]. |
| D7 | **Dérapage et virages** | Deux temps. D'abord adoucir le dérapage (angle de glisse 0,35 → environ 0,15 rad, seuil de mini-turbo vers 0,7 s) pour qu'il tienne dans les courbes actuelles [R07]. Ensuite redessiner 3 à 4 points de contrôle par circuit pour obtenir quatre à six virages de 90 à 180° à 25–40 m de rayon, charger le mini-turbo à l'angle tourné, ajouter un troisième palier [R05]. Décision liée : garder un seul long tour ou passer à trois tours sur une boucle plus courte [R07]. | Le jeu reste « tenir l'accélérateur et utiliser les objets » ; l'objectif « 2 super mini-turbos » reste inatteignable (0 réussite sur 33) [R05]. |
| D8 | **Plafonds de malus** | Élargir l'écart entre les coups (0,65 à 1,6 s), ramener la durée des obstacles posés à 12–15 s, donner une parade aux ralentissements globaux, ramener « Grand débat » à ×0,75, pas de pouvoir d'IA dans les 15 premières secondes, 6 s d'immunité aux pouvoirs globaux après un coup, alerte de projectile entrant, plafonner « Amendement » à 60 m [R05, R07]. | Environ 17 effets hostiles par course dont la plupart sans parade : le joueur le lit comme du bruit et non comme « quelqu'un m'a battu » [R07]. |
| D9 | **Aspiration, départ canon, niveaux de difficulté** | Ajouter l'aspiration (environ 25 lignes), le départ canon (environ 20 lignes), trois niveaux de difficulté avec gains ×0,8 / ×1 / ×1,3, un élastique de rattrapage exprimé en mètres ; faire partir le joueur en milieu ou en fond de grille [R05, R07]. | Aucune raison de rouler groupé, cinq premières secondes plates, une seule difficulté équivalente à un joueur qui tient l'accélérateur. |
| D10 | **Parcours invité** | Conserver localement les pièces, l'expérience et les objectifs d'un invité et proposer un vrai bouton « Créer un compte pour tout garder » sur les résultats, la sélection et la boutique ; montrer les statistiques d'un candidat verrouillé sur place [R07, R08]. | Douze candidats sur seize verrouillés, boutique entièrement désactivée, gains perdus, et aucun bouton aux trois endroits qui disent de créer un compte. |
| D11 | **Valeur de la Politibox et économie** | Plancher de 25 à 40 pièces par boîte ou compteur de garantie (une pièce ou une traînée toutes les 10 à 15 boîtes, sans doublon tant que le lot n'est pas complet), traînées en vente directe (1 500 à 4 000 pièces), première boîte gratuite ou à 100, pièces de niveau plafonnées ou fixées à 150 [R05, R07, R08]. | 70 % des boîtes rendent 5 ou 10 pièces pour 120 payées ; les traînées « exclusives » sont hors d'atteinte (environ 78 jours au plafond quotidien) ; le plafond quotidien ne limite ni les joueurs honnêtes ni les tricheurs [R05, R08]. |
| D12 | **Règles de salle** | (a) bouton « Quitter » dans une course en équipe ; (b) compte à rebours de 30 à 45 s dès la première arrivée humaine, avec la liste de ceux qui roulent encore ; (c) reconnexion et reprise d'une course après une coupure ; (d) envoi en direct des changements de l'Atelier aux joueurs connectés [R09, R14]. | Un joueur ne peut sortir qu'en fermant l'onglet ; un ami inactif bloque la salle jusqu'à 12 minutes ; une coupure fait perdre la course ; les joueurs d'une même salle voient des noms différents jusqu'au rechargement [R09]. |
| D13 | **Anti-triche du solo** | Tickets de course émis par le serveur (une récompense liée à un départ réel et au temps écoulé) et plafond quotidien d'expérience solo [R01]. Conséquence à accepter : une récompense solo exige que le serveur réponde au départ de la course. | Un script continue d'obtenir environ 15 000 pièces la première heure et environ 400 000 en 24 heures [R01]. |
| D14 | **Direction artistique des circuits** | Un climat signature par circuit avec la nuit comme identité de marque sur les cinq, et faire passer le tracé par le monument de chaque circuit (ce qui touche aussi le dessin des virages de D7) [R15]. | Les circuits restent indiscernables depuis le siège du pilote ; la palette nocturne n'existe que dans les menus et dans trois courses sur neuf de deux circuits [R15]. |
| D15 | **Base de données en cas de migration (liée à D3)** | Garder Neon comme base de référence au début (elle survit à une panne de la machine), Postgres local seulement pour l'analytique et les enregistrements de course ; passer au Postgres local plus tard, une fois les sauvegardes hors site testées [R14]. Le rapport 02 recommande l'inverse (voir § 5.4). | Sans décision, la migration bloque sur ce point. |

### 1.2 bis Réponses du propriétaire (25 décembre 2026)

Contexte donné par le propriétaire : le serveur cible (CPU seul, 24 Go) héberge aussi tous ses autres projets. Le but est de faire jouer beaucoup de monde en même temps en laissant le plus de ressources possible aux autres projets.

| N° | Réponse | Portée retenue |
|---|---|---|
| D1 | Oui | Montée r128 → r188 maintenant, sans attendre le test sur téléphone |
| D2, D4 | Sans objet | Le jeu quitte Render ; Cloudflare sera devant le serveur personnel |
| D3 | Serveur personnel | Exposé par Cloudflare ; migration après le reste |
| D5 | Service worker désactivé | — |
| D6 | Le propriétaire règle lui-même dans l'Atelier | — |
| D7 | Oui | Premier temps maintenant (dérapage adouci) ; redessin des virages plus tard ; un seul long tour |
| D8 | Oui | Toute la liste |
| D9 | Oui | Tout ; la difficulté compte le plus : pouvoir finir 2ᵉ ou 3ᵉ et monter de niveau pour viser la 1ʳᵉ place |
| D10 | Oui | — |
| D11 | Oui | Plancher de pièces et compteur de garantie ; traînées en vente directe. À régler avant la mise en production. À venir : publicités récompensées (politicoins, Politibox, un personnage contre 10 publicités) sous forme de petites quêtes |
| D12 | a, b, c, d | Les quatre, reconnexion comprise |
| D13 | Oui | Tickets de course solo |
| D14 | Oui, et plus large que la recommandation | « Le point le plus important. » Météo tirée au hasard et qui peut changer pendant une même course ; beaucoup plus de relief, de contenu et de densité ; des façades et des murs remplis, pas forcément modélisés (profondeur simulée), pour donner l'impression de rouler dans une vraie ville et d'explorer la carte. **Avancement :** météo tirée de la graine et changeante en course (fait) ; murs de rue peints sur Marseille, Montmartre et Versailles, fenêtres éclairées la nuit (fait) ; ligne d'horizon et monuments au bout des lignes droites sur les cinq circuits (fait) ; la pluie retire un peu d'adhérence (6 % de braquage, dérapage 18 % plus large au plus mouillé, décision du propriétaire ; protocole 5) (fait) ; restent les objets en relief contre les murs, la reprise des façades de l'Élysée et de Bourbon, le relief des bas-côtés |
| D15 | Garder Neon | — |
| PT-2 | Oui | Même sur téléphone le décor doit paraître dense, par des astuces sans triangles (textures avec impression de profondeur) ; compromis assumé avec la lenteur des téléphones |

### 1.3 Où en est-on

**Fait (déjà sur la branche).**

- Refonte du tableau de bord d'administration : statistiques par jour, fiche d'un joueur, fiche d'une course, filtres et tris, entrée dans une salle en cours, bannissement, crédit et débit de politicoins, expérience, don et retrait de n'importe quel candidat, pièce ou traînée ; confirmations avant un bannissement ou la fermeture d'une salle.
- Don de Jean-Luc Mélèche au compte nommé Sacha.
- Durcissement du serveur contre les arrêts : `catch` du gestionnaire de requêtes, URL invalide → 400, limite de trame à 1 Mo, gestionnaires d'erreur WebSocket, `ws` 8.23.4 (avis GHSA-37g9-w4hg-h9qr), délais du pool Postgres, journal des `unhandledRejection`.
- Salles : sortie de la salle au changement d'identité, paiement des seuls pilotes encore présents, prêt d'un candidat gratuit pour que six nouveaux comptes tiennent dans une salle, tolérance de 4 pings manqués.
- `POLITIKART_MAX_RACES=2` sur Render.
- Correctifs d'interface : clic des cabines d'essayage, panneau de pause en paysage.

**Fait aussi : les cinq chantiers d'implémentation, fusionnés dans la branche (résultats au § 1.4).**

1. Atelier d'administration : curseurs de statistiques par candidat, multiplicateur de temps de recharge, section « jeu global » (annonce, multiplicateurs d'expérience et de pièces), onglets, recherche, cartes repliables, export et import.
2. Particules GPU : quads instanciés sans état animés dans le shader de sommets, système d'ambiance par circuit, célébration d'arrivée.
3. Bogues de gameplay : IA coincée dans les chicanes et récupération, solo au pas fixe de 60 Hz, murs indulgents, délai d'inactivité en ligne, marche arrière en pente.
4. Optimisations de rendu : découpage et élimination des rubans de route, libération des ressources qui fuyaient, élimination des pièces et urnes lointaines, fusion des groupes statiques, passe d'ombres à cadence réduite, libération de la texture d'ombre du menu pendant les courses.
5. Optimisations de chargement : polices hors de la feuille de style et réduites, écran d'attente débloqué, `modulepreload` et requête du casting en parallèle, panneau réservé à l'administrateur séparé, message de démarrage à froid, moteur découpé par circuit, service worker avec interrupteur d'arrêt.

**À faire :** tout le reste de ce document. Le backlog complet (149 lignes, dont 32 faites et 7 faites en partie) est au § 8.1.

### 1.4 Résultats des cinq chantiers après fusion

Ces chiffres viennent des agents d'implémentation, mesurés sur leur branche avant fusion, sur la même machine sans carte graphique que le reste du document. Après fusion de l'ensemble : 1 368 tests du jeu et 224 tests du serveur passent, ainsi que le contrôle de types et le build.

| Chantier | Mesure | Avant | Après |
|---|---|---|---|
| Gameplay | Karts IA qui ne finissent jamais, sur 1 500 karts simulés | 61 | 0 |
| Gameplay | Écart de temps selon la fréquence d'affichage (30 à 240 Hz), mêmes commandes | jusqu'à 166 % | 0 % |
| Gameplay | Vitesse après un frottement prolongé contre un mur, départ à 42 m/s | 10,2 m/s | 34,3 m/s |
| Gameplay | Marche arrière en descente (Élysée, Versailles) | bloquée | −14,7 m/s |
| Chargement | Premier affichage, première visite en 4G lente | 3 492 ms | 700 ms |
| Chargement | Bouton « Jouer » visible, première visite en 4G lente | 3 988 ms | 3 131 ms |
| Chargement | Bouton « Jouer » visible, visite de retour en 4G lente | 989 ms | 185 ms |
| Chargement | Octets téléchargés avant le bouton « Jouer » | 454 kB | 335 kB |
| Chargement | Feuille de style (brotli) | 99,0 kB | 14,2 kB |
| Rendu | Appels de dessin par image en « détaillés », selon le circuit | 647 à 727 | 563 à 612 |
| Rendu | Appels de dessin de la passe d'ombres, selon le circuit | 162 à 233 | 112 à 174 |
| Rendu | Triangles par image en « légers », selon le circuit | 130 à 174 k | 90 à 138 k |
| Rendu | Tampons GPU vivants sur trois courses d'affilée (Élysée « légers ») | 1 692 → 3 445 | 967 → 1 086 |
| Rendu | Texture d'ombre du soleil | 2 048² | 1 664², même finesse |
| Particules | Systèmes d'ambiance par circuit, un appel de dessin chacun | aucun | 2 à 3 par circuit, 1 560 à 3 800 particules en « détaillés », 350 à 1 000 en « légers » |

Ce qui n'a pas été fait dans ces chantiers, et reste au backlog : le bas-côté roulable (le bord de route est meublé), la mise à jour des ombres une image sur deux (écartée : l'ombre du kart traînerait d'un demi-mètre), le portage sur GPU des effets liés aux karts, la mention du multiplicateur actif sur l'écran de résultats, les tickets de course solo. Conséquence à connaître : l'objectif « 2 super mini-turbos » est devenu inatteignable, puisqu'on ne peut plus charger un mini-turbo en frottant un mur ; il le restera jusqu'à la décision D7.

### 1.5 Retour des sept testeurs après fusion

Sept agents ont joué au build fusionné dans un vrai navigateur, sur un serveur local partagé : un par circuit (sur les deux niveaux de détail), un sur téléphone émulé (portrait et paysage, tactile), un sur les menus, l'Atelier, le tableau de bord et la fin de course. Même limite que partout : rendu logiciel, donc le jeu tournait à 0,2–0,5 fois la vitesse réelle, aucun testeur n'a pu faire un tour complet d'une traite, et rien ne vaut pour la fluidité. Aucun bloquant, aucune erreur de page, aucune requête échouée, aucun morceau de route manquant sur les cinq circuits.

**Corrigé à la suite de ces tests (dans la branche).**

| Défaut | Vu par | Correctif |
|---|---|---|
| Messages de course par-dessus la ligne de tour, les objectifs et la minimap ; titre d'événement et message empilés | 6 testeurs | Le message tient dans la colonne libre entre le HUD gauche et la minimap (sous les objectifs en portrait) ; le titre d'événement est plus petit que les chiffres du décompte |
| Versailles surexposé en climat « Midi » (gravier et pelouses presque blancs) | 2 testeurs | Les trois lumières de ce climat sont réduites de 24 % sur ce circuit (`track.dim`) |
| Murs « rails » : accélérer sans tourner suivait le mur pour 15 % de vitesse | 4 testeurs | Rouler contre un mur plafonne la vitesse à 70 % (`WALL_CAP`) |
| Banderoles lues en miroir (arrivée, tribune officielle, manifestation) | 4 testeurs | Tournées face aux karts qui arrivent |
| Pavés qui traversent la piste cyclable dans les trois virages relevés de Montmartre | 1 testeur | La piste et ses pointillés sont relevés là où le dévers change (`twistLift`) |
| Confettis, tracts et feuilles géants juste devant la caméra ; tempête de tracts et de feuilles | 4 testeurs | Taille à l'écran plafonnée, fondu à moins de 7 m ; tracts 1 200 → 800, feuilles 1 500 → 1 000 |
| Titres d'événement et messages par-dessus la célébration d'arrivée | 2 testeurs | Après la ligne, seul « ARRIVÉE ! » s'affiche |
| Chronomètre illisible sur ciel clair (« 8:41.88 » pour 0:41.88) | 3 testeurs | Police du corps en chiffres tabulaires, blanche avec ombre |
| Tableau de bord : champs non stylés ; débit annoncé à 99 999 pour 655 repris | 1 testeur | Champs habillés ; le message donne le montant réellement repris |

**Rive ouest de Marseille, refaite par un agent modélisateur (dans la branche).** La mer sous la Corniche était une nappe posée sur le relief, qui montait jusqu'à 18 m et s'étalait sur la colline. C'est maintenant une seule nappe plate au niveau de la mer ; le terrain au-delà de la route côtière descend sous l'eau, avec une bande de calcaire, des rochers et les embruns sur la ligne d'eau ; maisons, arbres et palmiers ne sont plus posés dans l'eau. Marseille y gagne 45 772 triangles en « détaillés » (839 114 → 793 342) ; les quatre autres circuits sont identiques au sommet près. Reste imparfait : entre 60 et 63 % du tour la vue donne sur un cap de pelouse et non sur la mer, et la ligne d'eau est plus grossière en « légers ».

**À faire, issu de ces tests.**

| ID | Constat | Gravité |
|---|---|---|
| PT-1 | Le décor (immeubles, arbres) n'est pas là pendant le décompte quand on lance vite la course ; il arrive à « PARTEZ ! ». À revoir sur un vrai GPU avant d'y toucher | à confirmer |
| PT-2 | « Légers » très nu : aucun habillage de bord de route sur ce niveau (Marseille et Montmartre surtout). Décision : quelques maisons et arbres en plus contre des triangles en plus sur téléphone | décision |
| PT-3 | « REMIS EN PISTE » déclenché par un seul testeur (en reculant dans une haie) ; quatre n'ont pas pu se coincer. À rejouer maintenant que les murs coûtent plus | à vérifier |
| PT-4 | Portrait : le compteur de vitesse chevauche les objectifs ; la ligne de tour passe sous la minimap | mineur |
| PT-5 | Résultats et pause plus hauts que l'écran à 960×540 et en paysage téléphone ; boutons sous la ligne de flottaison | mineur |
| PT-6 | Zones tactiles sous 40 px (fermeture de note, pastilles du garage, champs de texte) | mineur |
| PT-7 | Hors ligne, le titre dit « Le serveur se réveille… » | mineur |
| PT-8 | Atelier : l'import ramène sans prévenir les valeurs hors limites aux extrêmes ; « modifié » reste après « Valeurs d'origine » ; l'aperçu de l'annonce diffère du texte enregistré | mineur |
| PT-9 | Résultats : le multiplicateur d'expérience actif n'est pas mentionné ; « +55 politicoins +50 bonus du jour » se lit comme 105 | mineur |
| PT-10 | Tableau de bord : pas de section « Dernières courses » tant qu'aucune course d'équipe n'a eu lieu ; les courses solo ne sont que comptées ; seule l'action « Bannir » demande confirmation | mineur |
| PT-11 | Totaux de collection différents entre Compte (44) et Boutique (48) | cosmétique |
| PT-12 | Brume de Bourbon et fumées de Montmartre presque invisibles : les grossir ou les retirer. Lucioles de Versailles jamais visibles (pas de climat de nuit) | cosmétique |
| PT-13 | Portraits remplacés par des initiales en pause et aux résultats quand on traverse vite la sélection | cosmétique |
| PT-14 | Fenêtres éclairées la nuit non alignées avec les façades (Élysée) ; étoiles lues comme de la neige fondue (Montmartre) | cosmétique |
| PT-15 | Un kart arrêté face à la montée avance seul à 1 m/s (Montmartre, vu une fois) ; compteur à 47 km/h à l'arrêt en reculant dans une haie | mineur |

---

## 2. État des lieux mesuré

### 2.1 Chargement et bundle

Mesures prises sur le build livré, Chromium sans carte graphique, bridage réseau sans bridage CPU, médiane de 3 essais. « 4G rapide » = 8,1 Mbit/s et 165 ms d'aller-retour ; « 4G lente » = 1,44 Mbit/s et 562 ms. Le démarrage à froid de Render (environ une minute) n'est dans aucun tableau [R04].

**Ce qui est transféré à la première visite : 11 requêtes, 479 kB sur le réseau (1,62 Mo décodés) [R04].**

| Ressource | Réseau (brotli) | Brut | Bloque |
|---|---:|---:|---|
| `index.html` | 2,2 kB | 4,3 kB | tout |
| `index-*.css` | 102,0 kB | 196,9 kB | le premier affichage (dont 115,7 kB bruts de quatre polices en base64, soit environ 87 des 101 kB compressés) |
| `engine-race-*.js` | 155,4 kB | 502,2 kB | le titre |
| `three-*.js` | 107,8 kB | 529,7 kB | le titre |
| `react-*.js` | 58,7 kB | 218,8 kB | le titre |
| `index-*.js` | 36,9 kB | 137,7 kB | le titre |
| `engine-stage-*.js` | 13,2 kB | 32,9 kB | le décor 3D du titre (découvert tard) |

**Temps avant et après prototypes [R04].** FCP (« First Contentful Paint ») désigne le premier affichage de contenu. P1 = polices sorties de la feuille de style, feuille déplacée sous l'écran d'attente, préchargement ; P3 = P1 + point d'entrée minimal + polices réduites aux caractères utiles + service worker.

| Profil / visite | Mesure | Livré | P1 | P3 |
|---|---|---:|---:|---:|
| 4G rapide, première | FCP | 1 060 ms | 384 ms | 424 ms |
| 4G rapide, première | « Jouer » visible | 1 350 ms | 1 130 ms | 1 450 ms (essai bruité) |
| 4G lente, première | FCP | 3 610 ms | 796 ms | 880 ms |
| 4G lente, première | « Jouer » visible | 4 140 ms | 4 040 ms | 4 110 ms |
| 4G lente, retour | FCP | 984 ms | 1 008 ms | 428 ms |
| 4G lente, retour | « Jouer » visible | 1 110 ms | 1 240 ms | 724 ms |
| Serveur éteint, joueur de retour | titre | échec | échec | titre en 2,7 s |

Lecture : le premier affichage gagne 0,6 à 0,7 s en 4G rapide et 2,7 à 2,8 s en 4G lente par un simple changement de configuration ; le moment où « Jouer » apparaît ne bouge pas tant que le point d'entrée importe statiquement Three.js et le moteur (263 kB compressés).

**Travail demandé au GPU avant la première course [R04].**

| Phase | Programmes liés | Textures envoyées | Appels de dessin |
|---|---:|---:|---:|
| Navigation → « Jouer » visible | 4 | 4,7 Mo | 43 |
| → décor du titre prêt | 14 | 1,9 Mo | 99 |
| Titre au repos 25 s | 2 | 1,2 Mo | 240 |
| Titre → sélection → circuits | 4 | 1,1 Mo | 522 |
| « Lancer la course » → compte à rebours (Élysée) | 19 | 3,3 Mo | 738 |

Environ 44 programmes sont liés avant la première image de course. Three.js r128 lie chaque programme de façon synchrone. Le rapport estime, sans l'avoir mesuré, 0,5 à 2,5 s de titre gelé et 0,6 à 3 s au départ sur un téléphone de milieu de gamme [R04].

**Autres constats de bundle [R04].**

- 71 % du morceau `engine-race` n'est pas exécuté au titre ; 231 kB bruts (environ 71 kB compressés) ne servent qu'en course ; le décor propre aux cinq circuits pèse 91 kB bruts dont une course utilise un cinquième.
- Three.js r128 ne se réduit que de 11,5 % par élimination du code mort. Une version récente est **plus lourde** : +17 kB compressés pour les 68 symboles de l'application [R04], +8 kB pour une application minimale [R11]. La montée de version n'est pas une action de taille.
- zstd est 4,8 % moins bon que brotli 11 sur ce build : ne rien changer [R04, R13].
- En production, l'en-tête `cf-cache-status: DYNAMIC` apparaît sur tous les fichiers : la bordure Cloudflare de Render ne met rien en cache sur l'offre gratuite ; HTTP/2 et HTTP/3 sont déjà offerts [R13].

### 2.2 Exécution en course, par circuit et par niveau de détail

Mesures du rapport 10 : 16 points répartis sur un tour, 4 images rendues par point, 6 karts, processus en priorité temps réel sur un Xeon 2,1 GHz. Un téléphone de milieu de gamme est environ 2 à 4 fois plus lent par fil que ce cœur. « Détaillés » et « légers » sont les deux niveaux graphiques du jeu. Les triangles incluent la passe d'ombres. Aucune de ces colonnes n'est un nombre d'images par seconde.

| Circuit / niveau | JS par image, médiane / p95 (ms) | Appels de dessin min / méd / max | dont passe d'ombres (méd) | Triangles envoyés (méd) | Triangles de la scène | Textures GL vivantes (Mo) | Géométrie (Mo) | Allocation par image (kB) |
|---|---:|---:|---:|---:|---:|---:|---:|---:|
| Élysée / détaillés | 7,1 / 9,5 | 557 / 818 / 1 184 | 294 | 398 k | 840 k | 93,1 | 24,6 | 138 |
| Élysée / légers | 3,3 / 5,2 | 108 / 229 / 346 | 0 | 137 k | 266 k | 30,3 | 9,4 | 74 |
| Bourbon / détaillés | 7,4 / 11,9 | 459 / 849 / 1 044 | 234 | 433 k | 873 k | 82,9 | 24,5 | 117 |
| Bourbon / légers | 3,6 / 6,3 | 146 / 276 / 471 | 0 | 150 k | 262 k | 29,3 | 9,9 | 100 |
| Versailles / détaillés | 7,8 / 11,7 | 527 / 693 / 875 | 206 | 412 k | 1 000 k | 73,2 | 16,4 | 177 |
| Versailles / légers | 4,1 / 5,5 | 88 / 211 / 291 | 0 | 122 k | 256 k | 21,7 | 7,7 | 136 |
| Montmartre / détaillés | 8,7 / 12,3 | 411 / 851 / 1 515 | 233 | 363 k | 928 k | 154,6 | 23,8 | 179 |
| Montmartre / légers | 4,0 / 5,9 | 146 / 244 / 430 | 0 | 121 k | 248 k | 53,1 | 9,0 | 87 |
| Marseille / détaillés | 9,5 / 17,1 | 468 / 826 / 1 095 | 209 | 367 k | 889 k | 151,5 | 20,4 | 177 |
| Marseille / légers | 3,3 / 4,5 | 109 / 197 / 344 | 0 | 120 k | 227 k | 44,3 | 6,6 | 88 |

Lecture [R10] :

- En « détaillés », le JavaScript occupe 43 à 57 % d'une image de 16,7 ms avant tout travail du GPU. Le rendu Three.js (parcours de scène et envoi des appels) en représente 72 à 87 % ; la logique de jeu 0,4 à 1,1 ms.
- Les premières fonctions du profil sont partout les mêmes : test de visibilité par objet (`Frustum.intersectsObject`, 0,7 à 1,05 ms), recalcul des matrices de chaque objet à chaque image (`updateMatrix` et `updateMatrixWorld`, 1,15 à 1,3 ms cumulés), `projectObject` (1,35 à 1,66 ms). C'est le coût d'environ 2 400 objets, payé deux fois quand il y a une passe d'ombres.
- 1 714 à 2 197 objets projettent une ombre (658 k à 781 k triangles) dans une texture d'ombre de 2048².
- Deux cibles de 2048² de 16 Mo chacune sont vivantes en course, dont celle de l'écran de sélection, inutile à ce moment.

**Temps de construction d'un circuit (fil principal) [R10].**

| Circuit / niveau | Pré-construction JS (somme des phases, ms) | Plus grosses phases (ms) | CPU du fil principal, clic « départ » → course (ms) |
|---|---:|---|---:|
| Élysée / détaillés | 873 | décor 555, textures 158 | 909 |
| Élysée / légers | 457 | décor 192, pliage 70 | 572 |
| Bourbon / détaillés | 636 | décor 430 | 1 101 |
| Bourbon / légers | 269 | décor 127 | 617 |
| Versailles / détaillés | 822 | décor 428, textures 186 | 1 185 |
| Versailles / légers | 433 | décor 265 | 633 |
| Montmartre / détaillés | 667 | décor 415 | 1 228 |
| Montmartre / légers | 367 | décor 225 | 788 |
| Marseille / détaillés | 952 | décor 370, textures 257 | 1 444 |
| Marseille / légers | 198 | décor 72 | 657 |

Le rapport 04 donne 4,1 s de JavaScript pur pour construire l'Élysée sur la même machine chargée, en précisant lui-même qu'il faut en attendre environ la moitié sur une machine au repos. Le rapport 10 a refait la mesure en priorité temps réel, après avoir écarté une première passe sans cette priorité dont les médianes étaient 5 à 8 fois plus hautes. On retient les chiffres du rapport 10 comme meilleure estimation et celui du rapport 04 comme borne haute (voir § 8.2, arbitrage n° 5).

**Croissance d'une course à l'autre [R03, R10].**

| Mesure | Valeur | Source |
|---|---|---|
| Tampons GL vivants, Élysée légers, quatre courses de suite | 1 692 → 2 523 → 3 445 → 4 184, soit environ +830 tampons et +1,8 Mo par course qui survivent à un ramasse-miettes forcé | [R03] |
| Tampons GL vivants à l'écran de résultats, Marseille détaillés, trois courses | 7 083 → 9 055 → 10 467 | [R10] |
| Canevas 2D, textures et matériaux au même point de course, trois courses | canevas 82 → 91 → 136 ; textures 142 → 154 → 199 ; matériaux 590 → 629 → 828 | [R10] |
| Programmes de shaders, trois courses | 46 → 52 → 56 (détaillés), 55 → 59 → 62 (légers) | [R10] |
| Tas JavaScript à l'écran de résultats | +1 à +2,6 Mo par course | [R10] |

Trois courses ne suffisent pas à distinguer un cache qui se remplit d'une fuite sans borne ; la croissance des tampons, elle, est établie [R03, R10]. Sa correction est en cours d'intégration.

**Interface React [R06].** Pendant une course, React ne rend rien : 600 images simulées, 0 mise à jour React. En revanche chaque changement du magasin d'état relance tous les écrans : 386 nœuds DOM pour un invité, 3 895 à 6 117 pour l'administrateur, y compris pendant une course.

### 2.3 Capacité du serveur

Méthode : serveur lancé avec un stockage en mémoire, un humain et cinq IA par course, CPU lu dans `/proc`. L'offre gratuite de Render est **émulée** par un cgroup (0,1 CPU, 512 Mo) ; le vrai modèle CPU de Render est inconnu, ces résultats sont une estimation [R02].

**Sans limite de CPU [R02].**

| Courses | CPU du processus (% d'un cœur) | Mémoire résidente maximale | Débit d'instantanés | Octets par client |
|---|---|---|---|---|
| 1 | 7,9 – 8,0 % | 153 – 156 Mo | 30 /s | 47 – 53 kB/s |
| 2 | 12,5 % | 238 Mo | 30 /s | 44 kB/s |
| 4 | 23,4 – 24,1 % | 406 – 422 Mo | 30 /s | 44 – 45 kB/s |
| 8 | 27 – 32 % | 499 – 703 Mo | 22 – 28 /s (machine saturée) | 34 – 45 kB/s |

**Sous 0,1 CPU et 512 Mo (émulation de Render gratuit) [R02].**

| Courses | CPU utilisé (sur 10 %) | Instantanés /s | Écart p50 | Écart p99 | Écart max |
|---|---|---|---|---|---|
| 1 | 5,8 % | 30 | 33 ms | 93 ms | 196 ms |
| 2 | 10,0 % (saturé) | 29,2 | 4,9 ms (rafales) | 213 ms | 389 ms |
| 3 | 9,9 % (saturé) | 23,8 | 0 ms (rafales) | 378 ms | 673 ms |

**Autres chiffres serveur.**

| Mesure | Valeur | Source |
|---|---|---|
| Démarrage du processus Node | 153 à 272 ms sans limite, 1,2 à 1,7 s à 0,1 CPU : le démarrage à froid est celui du conteneur Render, pas de l'application | [R02] |
| Mémoire au repos | 63 à 66 Mo | [R02] |
| Coût d'une course dans le vrai worker, en temps réel | 36 à 65 ms de CPU par seconde de course (3,6 à 6,5 % d'un cœur), 62 à 95 Mo par course | [R10] |
| Part du minuteur à 4 ms dans ce coût | environ 11 ms par seconde de course | [R10] |
| Démarrage d'une course | environ 400 ms de CPU [R02] ; 0,8 à 1,35 s en comptant chargement, mise en place et compte à rebours [R10] ; environ 4 s de blocage à 0,1 CPU pour les courses déjà en cours [R02] | [R02, R10] |
| Mémoire : limite de 512 Mo | huit courses tiennent ; le processus est tué par le noyau vers 9 à 11 courses, et toutes les salles sont perdues | [R02] |
| Levier mémoire mesuré (`--max-semi-space-size`, `--max-old-space-size`) | 422 → 282 à 315 Mo pour 4 courses, soit 27 à 35 Mo de moins par course | [R02] |
| Travail visuel inutile côté serveur | `setFromEuler` 5,1 % et `updateKartVisual` 2,7 % de la boucle, ramasse-miettes 7,6 % | [R02] |
| `scrypt` (hachage de mot de passe) | 43 ms de CPU par connexion ou inscription, soit environ 0,4 s à 0,1 CPU | [R02] |

**Synthèse de capacité [R02].**

| Hôte | Limite qui joue | Courses simultanées jouables |
|---|---|---|
| Render gratuit (0,1 CPU, 512 Mo) | CPU | 1, 2 en mode dégradé |
| Render Starter (0,5 CPU, 512 Mo, environ 7 $ par mois) | mémoire | environ 5 |
| Serveur personnel 24 Go, code actuel | CPU puis fil principal qui relaie les instantanés | environ 10 à 12 par cœur ; saturation du fil principal attendue vers 60 à 80 courses |
| Serveur personnel, moteur instanciable et instantanés binaires | CPU | plusieurs centaines |

Le nombre de cœurs, l'emplacement et le débit montant du serveur personnel ne sont pas connus [R02, R14].

### 2.4 Bande passante

| Mesure | Valeur | Source |
|---|---|---|
| Taille d'un instantané (JSON, état complet à chaque fois) | 1,8 kB [R02] ; moyenne 2 031 octets, maximum 2 430, plus 79 octets privés [R05] ; 1 924 à 2 063 octets à 6 karts et 2 707 à 2 827 à 12 karts [R10] | [R02, R05, R10] |
| Fréquence | simulation à 60 Hz, instantanés à 30 Hz | [R02, R05] |
| Débit par joueur | 44 à 53 kB/s mesurés [R02] ; environ 65 kB/s calculés à partir de la taille [R05] ; 45 kB/s d'après le commentaire du code, repris par [R14] | [R02, R05, R14] |
| Répartition des octets | karts 712, cyclistes 722, obstacles 354, pièces 62, urnes 54 | [R05] |
| Course à six humains | environ 300 kB/s, 1 Go par heure de course [R02] ; 390 kB/s, 9,8 Mo par joueur et par course [R05] | [R02, R05] |
| Quota Render Hobby | 5 Go par mois, puis 0,15 $ par Go ; environ 31 heures-joueur à 45 kB/s | [R14] |
| Débit montant nécessaire en auto-hébergement | environ 40 Mbit/s pour 100 joueurs simultanés au débit actuel | [R02] |
| Gain attendu d'instantanés binaires en delta | 5 à 10 fois moins [R02] ; cible ≤ 6 kB/s par joueur, soit environ 250 heures-joueur et plus sur 5 Go [R14] | [R02, R14] |

### 2.5 Gameplay et économie (simulation sans affichage)

Méthode : moteur exécuté dans Node au pas fixe de 60 Hz ; 250 courses d'IA seules (50 par circuit) et 228 courses d'un « humain » scripté contre 5 IA. L'humain scripté n'évite pas les obstacles : ses nombres de coups sont une borne haute [R05].

| Mesure | Valeur |
|---|---|
| Karts IA qui ne finissent jamais | 61 sur 1 500 ; 59 courses sur 250 (24 %) avec un kart coincé plus de 20 s ou non arrivé ; Montmartre 26 courses sur 50 |
| Dérapage de l'IA sur 250 courses | 0,0 s, 0 mini-turbo |
| Virages de plus de 30° (rayon inférieur à 150 m) | Élysée 2, Bourbon 4, Versailles 4, Montmartre 0, Marseille 2 |
| Corrélation statistique ↔ place moyenne | vitesse −0,96 ; tenue de route +0,60 ; accélération +0,29 ; poids +0,05 |
| Tour solo sur l'Élysée | 117,4 s (Zemmoule) à 147,3 s (Bovin), 25 % d'écart |
| Taux de victoire en course à six | 55 % et 52 % pour les deux meilleurs ; 0 % pour trois candidats ; le hasard donnerait 17 % |
| Accélération 0 → 99 % de la vitesse de pointe | 1,40 s |
| Frottement continu contre un mur à 0,2 rad, depuis 42 m/s | stabilisation à 10,2 m/s (−76 %) |
| Dépendance à la fréquence d'affichage (solo) | Élysée 125,97 à 129,35 s et Montmartre 126,37 à 135,60 s pour les mêmes commandes entre 20 et 240 Hz ; une urne revient en 1,25 s à 144 Hz et 6 s à 30 Hz au lieu de 3 s |
| Coups reçus | médiane de 8 étourdissements (7,3 s) et 19 s de ralentissement ou de confusion par course de 135 s ; coût mesuré d'un coup 37 à 60 m (0,9 à 1,4 s) |
| Élastique de rattrapage de l'IA | multiplicateurs moyens 0,99 à 1,01 ; le couper change la place moyenne de 0,0 à 0,2 |
| Profil « moyen » contre 5 IA | place moyenne 2,63, 16 % de victoires, 85 pièces par course |
| Boutique complète | 32 350 pièces (candidats 22 300, pièces 10 050) |
| Politibox | 120 pièces ; retour moyen 29 pièces ; 70 % des boîtes rendent 5 ou 10 pièces ; une traînée donnée 0,125 % par boîte ; toutes les traînées : moyenne 1 809 boîtes, environ 120 000 pièces nettes |
| Niveaux | les niveaux 2 à 30 versent 46 400 pièces pour 19 720 points d'expérience, plus que toute la boutique |
| Netcode à 150 ms d'aller-retour (déduit du code, non mesuré) | les autres karts sont dessinés environ 190 ms derrière le sien, soit environ 8 m à pleine vitesse |

### 2.6 Mobile (mesures de mise en page)

Mesures par requêtes DOM sur des profils iPhone 13 et Pixel 5, dans Chromium ; pas de vrai Safari, pas de vrai clavier, pas d'encoche réelle [R08].

| Écran | Constat |
|---|---|
| Sélection du circuit, portrait | page de 2 070 px, bouton « Démarrer » à y = 1 997 : trois écrans de défilement pour lancer une course |
| Résultats | 1 682 px en portrait, 1 285 px pour 342 px visibles en paysage ; « Rejouer » sous la ligne de flottaison |
| Boutique, candidats, paysage | 6 071 px pour 294 visibles : vingt écrans pour 16 candidats |
| Commandes tactiles | pavé de direction de 152×73 px (portrait) ; le pouce droit gère quatre boutons, le gauche un seul |
| Cibles tactiles sous 44 px | fermeture de la note 24×24, puces du salon 30–31 px, champs 33 px, pause 42×42 |
| Texte sous 12 px | étiquettes à 9,5, 10 et 11 px ; le zoom par pincement est bloqué |
| HUD et commandes | chevauchements mesurés en portrait (iPhone 13) et en paysage (Pixel 5) |

---

## 3. Moteur : rester sur Three.js ou changer

### 3.1 La comparaison

Tailles mesurées pour une application minimale (un cube éclairé, matériau standard, lumière directionnelle), compressée en brotli [R11].

| | Three r128 (actuel) | Three r188 | Babylon.js 9.40 | PlayCanvas 2.25 |
|---|---|---|---|---|
| Application minimale, brotli | 105 kB | 113 kB en WebGL, 187 kB en WebGPU | 347 kB en WebGL, 406 kB en WebGPU | 232 kB (WebGL 2 seul) |
| Géométrie procédurale | excellente | excellente (même API) | bonne, conventions différentes (repère main gauche) | correcte, sans équivalent de `ExtrudeGeometry`, `LatheGeometry`, `TubeGeometry`, `CatmullRomCurve3` que le jeu utilise |
| Exécution sans affichage dans Node (serveur) | fonctionne | fonctionne (94 % des tests moteur passent sans modification) | `NullEngine` | graphe de scène vérifié, application complète non testée |
| WebGPU et calcul sur GPU | non | oui, avec repli WebGL 2 | oui, le plus mûr | oui |
| Coût de migration estimé | 0 | 3 à 5 semaines jusqu'à r188 en WebGL ; 3 à 6 semaines de plus pour des fonctions WebGPU optionnelles | 4 à 6 mois | 4 à 6 mois |

Grille de décision du rapport 11 (notes de 1 à 5, pondérées ; ce sont des jugements du rapport, pas des mesures) :

| Critère | Poids | Rester en r128 | Monter Three.js | Babylon.js | PlayCanvas | Godot / Unity |
|---|---:|---:|---:|---:|---:|---:|
| Coût et risque de migration | 25 | 5 | 4 | 1 | 1 | 1 |
| Taille du téléchargement et démarrage à froid | 15 | 5 | 5 | 2 | 3 | 1 |
| Plafond de performance sur téléphone | 15 | 2 | 4 | 4 | 4 | 2 |
| Plafond de qualité visuelle | 15 | 1 | 4 | 5 | 4 | 4 |
| Simulation partagée avec le serveur Node | 10 | 5 | 5 | 3 | 3 | 1 |
| Adéquation à la géométrie procédurale | 10 | 5 | 5 | 3 | 2 | 2 |
| Écosystème, documentation, pérennité | 10 | 2 | 5 | 4 | 3 | 4 |
| **Total sur 500** | 100 | **365** | **445** | **290** | **270** | **200** |

Les autres moteurs sont écartés pour des raisons simples [R11] : Godot (pas de WebGPU sur le web, téléchargement de plusieurs mégaoctets, réécriture complète), Unity (téléchargement et mémoire lourds, réécriture en C#), Bevy (réécriture en Rust, gros binaire), Orillusion (WebGPU seul, pas de repli), Needle et react-three-fiber (surcouches de Three.js sans intérêt pour un jeu procédural écrit à la main).

### 3.2 Le verdict

**Monter Three.js sur place**, pour trois raisons [R11] :

1. **Le coût se compte en semaines, et il y a des preuves.** 6 noms sur 132 ont disparu ; 1 089 tests sur 1 155 passent en r188 sans changer une ligne. Les 46 échecs se regroupent autour de la gestion des couleurs, d'un correctif de shader et d'assertions de type instantané ; une quinzaine sont peut-être de simples dépassements de délai dus à la machine chargée. Le rapport demande de relancer la comparaison sur une machine calme avec une base r128.
2. **On garde ce qu'aucun autre moteur n'offre** : le plus petit téléchargement et un seul code moteur partagé entre le navigateur et les workers du serveur.
3. **On débloque les fonctions modernes sans y engager les téléphones** : `compileAsync` (compilation de shaders non bloquante), `BatchedMesh`, ombres en cascade (`SunLight`), puis WebGPU en option.

Ce que la montée ne fera pas [R04, R11, R13] : accélérer le téléchargement. Three.js représente moins d'un quart des octets et grossit légèrement. Le gain attendu est sur le fil principal (gels de compilation) et sur le plafond de qualité.

**WebGPU reste une option, pas une base.** La couverture mondiale est de 88,5 % en décembre 2026, mais environ un iPhone sur cinq était encore limité à WebGL à la mi-2026 et Firefox sur Android et Linux ne l'active pas par défaut : un chemin WebGL 2 est obligatoire au moins jusqu'en 2027. Surtout, `WebGPURenderer` a un problème de performance ouvert pour les scènes à nombreux objets (ticket n° 30560, ouvert depuis février 2025) : 4 000 objets coûtaient 4,5 ms de CPU par image avec `WebGLRenderer` contre 9,7 ms avec `WebGPURenderer` en r183. Les scènes de Politikart sont exactement ce cas [R11, R12].

**Physique : garder le modèle arcade maison.** Les jeux de kart tirent leur sensation de règles réglées à la main ; la simulation doit tourner à l'identique côté serveur ; un moteur physique en WebAssembly ajouterait 0,5 à 0,85 Mo au téléchargement (Rapier 852 kB, Jolt 512 kB, Havok 501 kB en brotli) [R11].

### 3.3 Ce qui casse dans ce code

D'après la revue du rendu [R03] et le guide de migration cité par [R11] :

| Zone | Où | Changement |
|---|---|---|
| Gestion des couleurs activée par défaut (r152) | 41 sites `new THREE.Color(hex)` en course ; conversions manuelles dans `trail.js:70`, `kart.js`, `pilot.js`, `preview.js`, `stagelook.js:56` | Toutes les couleurs de course se décalent ; les conversions manuelles de l'écran de sélection comptent double. Mode de compatibilité : `ColorManagement.enabled = false` et sortie en `LinearSRGBColorSpace`. |
| `outputEncoding`, `texture.encoding`, `sRGBEncoding` (supprimés) | `stagelook.js:33`, `primitives.js:47`, `fabric.js:231`, `hemicycle.js:278`, `kartstage.js:61`, `preview.js:1306` | `outputColorSpace`, `texture.colorSpace`. |
| Unités de lumière (r155) | `climate.js:77-80`, `stagelook.js:34` | Plus d'interrupteur ; multiplier les intensités par π pour garder l'aspect. |
| Noms de morceaux de shader | `hemicycle.js:266`, `pilot.js:183`, injection de contour dans `stagelook.js:101-189` | Chaque remplacement de chaîne dans `onBeforeCompile` doit être reciblé (`opaque_fragment`). |
| Mécanique interne des programmes | `preview.js:705`, `prebuild.js:217-227`, `preview.js:731` | À remplacer par `renderer.compileAsync()`. |
| `BufferAttribute.updateRange` | `vfx.js:544` | `addUpdateRange()` / `clearUpdateRanges()`. |
| Visibilité des `InstancedMesh` | `instanced.js:117-129` | Supprimer le contournement et appeler `computeBoundingSphere()` après écriture des matrices. |
| Lecture d'attributs normalisés | `geo.js:126-131` | Supprimer l'aide qui divise déjà (elle diviserait deux fois). |
| Type d'ombre | `render.js:30` (`PCFSoftShadowMap`) | Déprécié en WebGL ; vérifier l'aspect. |
| Tests | empreintes des karts (`kart.test.js`), budgets de triangles | À refiger après vérification. |

Non concerné : aucune utilisation de l'ancienne classe `Geometry`, aucun import de `examples/jsm`, la fusion de géométries est celle de `geo.js` [R03].

### 3.4 Plan de migration par étapes

Effort pour un développeur, estimations du rapport 11.

| Étape | Travail | Effort | Critère de sortie | Statut |
|---|---|---|---|---|
| 0. Filet de sécurité | Captures de référence de chaque circuit, de l'écran de sélection, du garage et de la Politibox à caméra et graine fixes ; relevé des temps d'image et des appels de dessin sur deux vrais téléphones | 2 à 3 jours | Captures reproductibles à quelques /255 près en r128 | À faire |
| 1. r128 → r151 (dernière version avant le changement de couleurs) | Corrections mécaniques : renommage `mergeGeometries`, atténuation des lumières (`decay`), sphères englobantes des `InstancedMesh`, alias supprimés ; client et serveur ensemble, dans un seul commit | 3 à 4 jours | Tests unitaires et de bout en bout au vert, captures quasi identiques | À faire |
| 2. r151 → r188, apparence de compatibilité | `texture.colorSpace` et `outputColorSpace` ; aspect de course conservé par `ColorManagement.enabled = false` et intensités × π ; ancre du contour (`opaque_fragment`) ; `PCFShadowMap` ; `Timer` | 1 à 1,5 semaine | Tests au vert, captures de course dans la tolérance ; **livrer** | À faire |
| 3. Couleurs et lumières correctes | Activer la gestion des couleurs famille de scènes par famille ; retirer l'aide `linear()` ; régler les climats ; unifier les aspects course et sélection ; mappage tonal partout | 1 à 2 semaines | Validation visuelle du propriétaire, circuit par circuit | À faire |
| 4. Performance et qualité sur le chemin WebGL | Regrouper le décor statique (fusion ou `BatchedMesh`), niveaux de détail, ombres en cascade, préchauffage `compileAsync` derrière l'écran de chargement, matériaux moins chers sur téléphone | 2 à 3 semaines | Appels de dessin et temps d'image meilleurs que la référence de l'étape 0 sur les deux téléphones | À faire |
| 5. Palier WebGPU optionnel | Second moteur de rendu derrière un interrupteur et un test de capacité, dans un morceau séparé ; portage en TSL des matériaux à shader personnalisé ; particules par calcul GPU ; flou lumineux et anticrénelage | 3 à 6 semaines | Activé seulement là où il mesure plus vite que WebGL sur chaque téléphone de test | À faire |
| 6. Choix du défaut | Revoir le ticket n° 30560 et les mesures à chaque version | continu | — | À faire |

Les étapes 1 et 2 sont la montée proprement dite (2 à 3 semaines). Les étapes 3 et 4 sont celles où le joueur voit un bénéfice [R11].

**Ordre par rapport au reste du plan.** Les rapports 03, 04 et 12 demandent tous de faire d'abord les optimisations qui marchent en r128 (petites, mesurables, indépendantes), puis la montée de version. Le rapport 04 demande en plus de réduire le nombre de programmes de shaders avant la montée. C'est l'ordre retenu au § 4.

**Risques [R11].**

| Risque | Probabilité | Parade |
|---|---|---|
| L'aspect dérive de façon difficile à cerner (changements de rendu physique en r181, r187, r188) | élevée | captures de l'étape 0, deux sauts, accepter de régler plutôt que chercher l'identité au pixel après l'étape 2 |
| Simulations client et serveur divergentes si un seul côté monte | moyenne | une seule version de `three` pour tout l'espace de travail, montée en un commit |
| `WebGPURenderer` plus lent que `WebGLRenderer` sur téléphone | élevée aujourd'hui | étape 5 optionnelle et mesurée ; le regroupement de l'étape 4 passe avant |
| iOS tue l'onglet pour excès de mémoire avec environ un million de triangles | moyenne | partager les géométries, libérer entre les écrans, plafonner le ratio de pixels (déjà 1,5 sur téléphone) |
| Three.js casse quelque chose toutes les 7 à 11 semaines | certaine | versions figées, deux montées par an avec la suite de captures |
| Les passes d'occlusion ambiante et de reflets ont été retirées du chemin WebGL en r188 | moyenne | occlusion ambiante précalculée dans les couleurs de sommets ; effets d'écran réservés au palier WebGPU |

---

## 4. Plan par étapes

Les phases sont classées par valeur et par risque : d'abord ce qui empêche le jeu de tomber ou de tricher, puis ce que le joueur ressent à chaque course, puis les chantiers longs. Plusieurs phases peuvent avancer en parallèle (les phases 2, 3 et 5 ne touchent pas les mêmes fichiers).

Lecture des tableaux : l'effort est S (moins d'un jour), M (un à trois jours) ou L (une semaine ou plus). Il vient du rapport quand celui-ci le donne ; sinon c'est une estimation de ce plan. La colonne « Source » renvoie au rapport et, quand il existe, au numéro du constat dans ce rapport. Les identifiants (SEC-1, RND-3…) sont repris dans le backlog complet du § 8.1.

### Phase 0 — Ne plus tomber, ne plus se faire piller

**But.** Qu'aucun message d'un inconnu ne puisse arrêter le serveur, vider sa mémoire ou fabriquer des pièces.

| ID | Tâche | Gain attendu | Risque | Effort | Statut | Source |
|---|---|---|---|---|---|---|
| SEC-1 | Gestionnaire `error` sur chaque WebSocket et limite de trame (1 Mo) ; avant correction, une trame de plus de 16 kB ou mal formée arrêtait le processus (`server.js:462-479`) | Plus d'arrêt du serveur par un seul message | faible | S | Fait | [R01] critique 1, [R09] BUG-01 |
| SEC-2 | URL invalide (`GET //`) → réponse 400 au lieu d'une exception fatale (`server.js:197-198`) ; `catch` global du gestionnaire de requêtes ; journal des `unhandledRejection` | idem | faible | S | Fait | [R01] critique 2 |
| SEC-3 | `ws` 8.22.0 → 8.23.4 (avis GHSA-37g9-w4hg-h9qr) | Faille connue fermée | faible | S | Fait | [R01] élevé 7 |
| SEC-4 | Quitter la salle quand un socket change d'identité ; avant correction, un seul compte occupait les 16 emplacements de course (425 Mo, 3,65 s de CPU sur 10 s) | Plus de blocage du multijoueur par un compte | faible | S | Fait | [R01] élevé 4 |
| SEC-5 | `POLITIKART_MAX_RACES=2` sur Render | Le serveur refuse proprement au lieu de saturer | une troisième salle doit attendre | S | Fait | [R01], [R02] R-1 |
| SEC-6 | Ne payer que les pilotes encore présents dans la salle à l'arrivée | Fin de la ferme à pièces par abandon | faible | S | Fait | [R01] moyen 9 |
| SEC-7 | Délais du pool Postgres (connexion, requête) | Une base lente ne fige plus le serveur | faible | S | Fait | [R02] S-1 |
| SEC-8 | Écho de ping et tampon d'envoi non bornés : valider `n` et `at`, fermer un socket dont `bufferedAmount` dépasse 1 Mo, ramener `FAST_PER_S` de 600 à environ 300 | Avant correction, un seul socket fait passer la mémoire de 66 à 138 Mo en 8 s ; à 512 Mo c'est une mise à mort par le noyau | faible | S | À faire | [R01] élevé 3, [R02] R-7 |
| SEC-9 | Tickets de course solo émis par le serveur (`POST /api/race/start`), plafond quotidien d'expérience solo, pièces de niveau comptées dans le plafond, usage de `lastRaceAt` | Ferme environ 15 200 pièces la première heure et environ 400 000 en 24 h | le solo récompensé exige un serveur éveillé (décision D13) | M | Fait pour le plafond d'expérience solo (3 000 par jour) ; À faire pour les tickets de course et `lastRaceAt` | [R01] élevé 5, [R05] B6, [R09] BUG-12 |
| SEC-10 | `TRUST_PROXY` numérique au lieu de `first` (adresse falsifiable), sémaphore à 2 places sur `scrypt`, budget d'inscriptions, administrateur exempté du verrou global (aujourd'hui 100 échecs en 15 min verrouillent l'administrateur), mot de passe de 8 caractères minimum | Fin de l'inondation `scrypt` et du verrouillage de l'administrateur par un tiers | une mauvaise valeur de `TRUST_PROXY` fausse les limites par adresse : à vérifier sur Render | S | À faire | [R01] élevé 6 |
| SEC-11 | `resourceLimits` sur les workers de course, fin d'une course inactive après 60 s, plafond de courses par compte et par heure | Une course folle ne tue plus le processus entier | faible | S | Fait pour l'inactivité en ligne (l'IA prend le volant après 10 s) ; À faire pour le reste | [R01] élevé 4, [R02] R-2 |
| SEC-12 | Écriture atomique des statistiques et des pièces (colonnes atomiques ou file de promesses par compte) ; aujourd'hui lecture-modification-écriture : 2 340 pièces versées contre un plafond de 1 500 avec 1 à 5 ms de latence de base | Plafond quotidien réellement tenu | migration de schéma | M | À faire | [R01] moyen 8, [R02] S-7 et S-8 |
| SEC-13 | Ouverture de Politibox dans une transaction | Pas de boîte payée sans lot ni de lot sans paiement | faible | S | À faire | [R01] moyen 12 |
| SEC-14 | Plafond de sockets par adresse (un test en a ouvert 380 sur les 400 de `MAX_CONNS`) | Un seul poste ne prend plus toutes les places | joueurs derrière une même adresse (école, entreprise) : prendre un plafond large | S | À faire | [R01] moyen 10, [R09] BUG-13 |
| SEC-15 | `/api/roster` jusqu'à environ 8 Mo sans cache : ETag, ou images séparées avec nom haché | Bande passante et CPU épargnés | faible | S–M | À faire | [R01] moyen 11 |
| SEC-16 | Lot de points faibles : sockets qui survivent à la déconnexion et au changement de mot de passe ; identifiant `__proto__` dans le stockage fichier ; `checkPassword` sur un hachage abîmé ; amis non bornés (plafonds 100 et 30) ; noms d'invités libres ; codes de salle à 4 lettres (331 776 combinaisons) ; sessions jamais purgées ; compteurs `integer` → `bigint` ; CORS `*` ; CSP `connect-src ws: wss:` ; 8 fichiers `.map` publics (5,4 Mo) ; détail de `/api/kr` ; `Math.random` pour les boîtes | Surface d'attaque réduite | faible | M au total | À faire | [R01] faibles 13–20, [R02] ST |
| SEC-17 | Image Docker : même version de Node qu'en développement (l'image tourne en Node 26.10, le développement en Node 22), `NODE_OPTIONS=--max-old-space-size=256`, image figée par empreinte | Comportement identique entre test et production | faible | S | À faire | [R01] |
| SEC-18 | Vérifier l'en-tête `Origin` à l'ouverture du WebSocket | Indispensable dès que le client est servi depuis une autre origine (phase 6) | liste d'origines à tenir à jour | S | À faire | [R14] |

Points vérifiés et jugés sains par la revue de sécurité : routes d'administration, service des fichiers statiques, injection de script stockée, achats, sessions et mots de passe, entrées de course, limites de taille des corps de requête [R01].

### Phase 1 — Bogues de course et de salle (ce que le joueur voit casser)

**But.** Qu'une course se déroule de la même façon pour tout le monde et qu'on puisse toujours en sortir.

| ID | Tâche | Gain attendu | Risque | Effort | Statut | Source |
|---|---|---|---|---|---|---|
| JEU-1 | IA coincée dans les chicanes : cible de trajectoire corrigée et récupération quand un kart ne progresse plus | 24 % des courses simulées ont un kart coincé (52 % sur Montmartre) → 0 | changer la conduite de l'IA déplace l'équilibrage : relancer les simulations | M | Fait | [R05] B1, amélioration 1 |
| JEU-2 | Solo au pas fixe de 60 Hz, comme le serveur | Fin de l'écart de temps jusqu'à 7 % selon l'écran ; course identique en solo et en ligne | il faut interpoler l'affichage entre deux pas pour éviter un tremblement | M | Fait | [R05] B2, amélioration 2 |
| JEU-3 | Constantes en `1/60` écrites en dur (`items.js:50`, `race.js:219`, `physics.js:144-145`) | Urnes et minuteries exactes à toute fréquence | réglé de fait par JEU-2 | S | Fait | [R05] B3 |
| JEU-4 | Murs indulgents : un frottement ne retire plus 76 % de la vitesse ; vrai bas-côté (mur à `hw + 4`, ralentissement ×0,8) | Une erreur de trajectoire coûte du temps sans arrêter le kart | modifie les temps au tour | S–M | Fait pour les murs ; À faire pour le bas-côté (le bord de route est meublé) | [R05] B4, amélioration 3 ; [R07] B-4 |
| JEU-5 | Marche arrière en descente (`physics.js` 103–105) | Un joueur bloqué face à un mur peut repartir | faible | S | Fait | [R07] B-1 |
| JEU-6 | Délai d'inactivité en ligne : un pilote qui ne touche à rien est retiré | Une salle n'attend plus un absent | seuil à régler pour ne pas exclure un joueur sonné | S | Fait (l'IA prend le volant après 10 s sans commande ; un pilote absent à l'arrivée n'est pas payé) | [R05], [R09] BUG-05 |
| JEU-7 | Onglet masqué : le kart solo continue de rouler | Mise en pause propre | faible | S | À faire | [R05] B7 |
| JEU-8 | Objectifs de course inatteignables (« 2 super mini-turbos » 0 sur 33, « sans être sonné ») et défauts mineurs : charges d'objet volées, kart arrivé qui gagne encore des objectifs, cumul compté 3, `NaN` dans « Mégaphone », élastique qui suit un humain arrivé | Un tiers des tirages d'objectifs ne paie plus zéro en silence | faible | S–M | À faire | [R05] B8–B15 |
| JEU-9 | Générateur aléatoire propre à la course (aujourd'hui `Math.random` partagé avec Three.js) | Rend possibles les rediffusions, les fantômes et les tests reproductibles | faible | S | À faire | [R05] B13 |
| SAL-1 | Tolérance de 4 pings manqués : les joueurs dont le circuit se construit lentement ne sont plus déconnectés au départ | Fin de la déconnexion au départ sur appareil lent | faible | S | Fait | [R09] BUG-02 |
| SAL-2 | La salle prête un candidat gratuit : six nouveaux comptes tiennent dans une salle (quatre auparavant) | Salle complète possible entre amis débutants | faible | S | Fait | [R09] BUG-03 |
| SAL-3 | Bouton « Quitter » dans une course en équipe (aujourd'hui Échap ne fait rien et `#b-quit` est masqué) | On sort sans fermer l'onglet | faible | S | Fait (D12) | [R09] BUG-04 |
| SAL-4 | Compte à rebours de 30 à 45 s après la première arrivée humaine, et affichage de ceux qui roulent encore | Fin de l'attente jusqu'à 12 minutes | règle de jeu visible : décision D12 | S–M | Fait (D12) | [R09] BUG-05 |
| SAL-5 | Reconnexion et reprise de course ; avis aux autres joueurs quand quelqu'un tombe | Une coupure ne fait plus perdre la course | état de session à garder côté serveur | L | Fait (D12) | [R09] BUG-06, [R14] étape 5 |
| SAL-6 | Message `roster` poussé aux clients connectés après une sauvegarde de l'Atelier | Tout le monde voit le même casting sans recharger | faible | S–M | À faire (D12) | [R09] BUG-10 |
| UI-1 | Bouton des cabines d'essayage cliquable (`pointer-events`) | — | — | S | Fait | [R08] B1 |
| UI-2 | Panneau de pause visible en paysage (593 px dans 342) | — | — | S | Fait | [R08] B2 |
| UI-3 | Écran des circuits : touche Entrée, bouton de départ visible à 1366×768 (`#b-start` était à y = 973) | Lancer une course sans défiler | faible | S | À faire | [R07] B-2 |
| UI-4 | Portraits sur l'écran de résultats en « légers » (initiales aujourd'hui), caméra du compte à rebours sur le joueur, compteurs de collection cohérents (0/44 contre 4/48), toast qui ne se ferme jamais, bonus quotidien affiché deux fois, libellés | Finitions visibles à chaque course | faible | S–M | À faire | [R07] B-3, B-5 à B-11 ; [R08] B7–B11 |

### Phase 2 — Chargement

**But.** Afficher quelque chose en moins d'une demi-seconde, le titre en moins de 2 s, le départ en moins de 3 s (budgets proposés par [R13]).

| ID | Tâche | Gain attendu | Risque | Effort | Statut | Source |
|---|---|---|---|---|---|---|
| CHG-1 | Sortir les quatre polices de la feuille de style (fichiers WOFF2 séparés, `font-display`) et les réduire aux caractères utilisés | Feuille de style 102 → environ 14 kB ; −16,8 kB de polices | bref affichage en police de repli | S | Fait | [R04] actions 2 et 4 |
| CHG-2 | Débloquer l'écran d'attente : feuille de style chargée après le premier affichage | FCP 1 060 → 384 ms (4G rapide), 3 610 → 796 ms (4G lente), mesuré sur prototype | faible | S | Fait | [R04] action 3 |
| CHG-3 | `modulepreload` des morceaux et requête du casting (`/api/roster`) en parallèle | Décor du titre découvert plus tôt | faible | S | Fait | [R04] action 5 |
| CHG-4 | Panneau d'administration hors du bundle des joueurs (il était importé par `Hud.tsx`) | −6,3 kB pour chaque joueur | faible | S | Fait | [R04] action 7 |
| CHG-5 | Message d'attente explicite pendant le réveil du serveur | Le joueur sait pourquoi le multijoueur tarde | faible | S | Fait | [R04] action 8, [R02] |
| CHG-6 | Découper le moteur par circuit (le décor des cinq circuits pèse 91 kB bruts, une course en utilise un cinquième) | Environ 28 kB compressés en moins avant la première course | plus de requêtes ; préchargement à régler | M | Fait | [R04] action 10 |
| CHG-7 | Service worker avec interrupteur d'arrêt et contrôle de version | Retour en 4G lente : FCP −550 ms, titre −390 ms ; titre même serveur éteint | client périmé une visite ; Safari efface le stockage après 7 jours sans visite | M | Fait, activé par défaut (`POLITIKART_SW=off` au build pour le couper) ; à confirmer par D5 | [R04] action 6, [R13] |
| CHG-8 | Coquille d'abord : le titre et « Jouer » ne dépendent plus de Three.js ni du moteur | Chemin critique 465 → environ 145 kB ; « Jouer » −0,6 s (4G rapide) et −2,3 s (4G lente) | refonte du point d'entrée (`store.ts` importe 20 modules moteur) | M–L | À faire | [R04] action 9, [R06] |
| CHG-9 | Construire le circuit dans un Worker (fil d'exécution séparé) et renvoyer les tampons par transfert sans copie (environ 3 Mo par circuit) | Le titre et les menus ne gèlent plus pendant 0,2 à 1 s de construction (mesure [R10]) | les textures sur canevas demandent `OffscreenCanvas` ou un tracé côté fil principal | M–L | À faire | [R04] action 12, [R13] |
| CHG-10 | Mettre en cache la géométrie construite (IndexedDB), par empreinte de build, circuit et niveau de détail | La deuxième course sur un circuit saute décor, pliage et rubans (environ 2,7 des 4,1 s mesurées par [R04]) | quota de stockage sur iOS | M, après CHG-9 | À faire | [R04] action 13 |
| CHG-11 | Cache des portraits et images générées ; pré-construction lancée plus tôt ; bouton « Course rapide » | Départ plus court pour un joueur de retour | faible | M | À faire | [R04] actions 11 et 14, [R13] |
| CHG-12 | Réduire le nombre de programmes de shaders (environ 44 avant la première image) puis les compiler sans bloquer une fois Three.js monté (`compileAsync`) | Supprime les gels estimés à 0,5–2,5 s au titre et 0,6–3 s au départ sur téléphone (estimation non mesurée) | dépend de la phase 7 pour la partie asynchrone | M | À faire | [R04] actions 16–17, [R12] § 6.2 |
| CHG-13 | Mesure en production : marques de performance maison envoyées par `sendBeacon`, budget de taille en intégration continue (`size-limit`) | Les prochaines décisions reposent sur de vrais appareils | faible | S | À faire | [R13] |

À ne pas faire, d'après les mesures et la recherche : passer à zstd, Early Hints, Speculation Rules, `SharedArrayBuffer`, remplacer React [R04, R13].

### Phase 3 — Rendu sur Three.js r128 (avant la montée de version)

**But.** Diviser le travail envoyé au GPU et le coût de parcours de scène, sans changer l'aspect. Les cibles par image proposées par la revue artistique sont : en « détaillés » 220 k triangles et 150 appels en passe principale, 60 k triangles et 40 appels en passe d'ombres ; en « légers » 80 k triangles, 70 appels, pas d'ombres [R15]. Les gains ci-dessous sont des estimations de comptage : à confirmer sur deux vrais téléphones (étape 0 du § 3.4).

| ID | Tâche | Gain attendu | Risque | Effort | Statut | Source |
|---|---|---|---|---|---|---|
| RND-1 | Découper les rubans de route (13 maillages longs d'un tour, jamais éliminés) en tronçons (`CHUNK=128`) | « Légers » : −40 à −50 % de triangles (80 à 109 k des triangles viennent de ces rubans) | coutures visibles si les sommets ne sont pas partagés proprement | S | Fait | [R03] F1, [R15] § 5.2 |
| RND-2 | Passe d'ombres : ne la refaire qu'une image sur deux en calant la caméra d'ombre sur la grille de texels, liste réduite d'objets qui projettent, boîte plus serrée | Environ la moitié de la passe, qui pèse 35 à 45 % des appels en « détaillés » | ombres qui traînent derrière un kart rapide : garder les karts à chaque image ou passer aux ombres « pastille » | S–M | Fait (calage sur la grille de texels, boîte visée devant la caméra, petites pièces de kart sans ombre) ; écarté : une image sur deux (l'ombre du kart traînerait) | [R03] F2, [R12] § 3.3, [R15] |
| RND-3 | Fuite de ressources GPU entre deux courses : `InstancedMesh.dispose()`, libération des sources de pliage | +830 tampons et +1,8 Mo par course aujourd'hui ; une session de 20 courses accumule environ 16 000 tampons et 35 Mo | libérer un objet encore utilisé : test de non-régression sur 4 courses | S | Fait | [R03] F4, [R10] |
| RND-4 | Pièces et urnes : n'afficher que celles proches | −15 à −20 k triangles | faible | S | Fait | [R03] F10 |
| RND-5 | Fusionner les groupes statiques (cyclistes, éléments de décor) ; 46 % des maillages instanciés ne portent que 1 ou 2 copies | −400 à −500 maillages et −300 à −400 appels en « détaillés » | un objet fusionné ne peut plus être masqué seul | M | Fait | [R03] F3 et F6 |
| RND-6 | Libérer la texture d'ombre de l'écran de sélection pendant la course | −16 Mo par cible (le rapport 03 chiffre le gain à 32 Mo) | à recréer au retour au menu | S | Fait | [R03] F12, [R10] |
| RND-7 | Régulateur de qualité : mesurer le temps d'image par fenêtres de 45 images (75e centile) et descendre une échelle — ratio de pixels 2 → 1,5 → 1,25 → 1, puis ombres, distance d'affichage, foule et particules ; niveau mémorisé | Estimé comme le plus gros gain sur téléphone (30 à 60 % de temps GPU sur les appareils limités par le remplissage) — inférence du guide, rien de mesuré sur Politikart | oscillation entre deux niveaux : prévoir une hystérésis | M | À faire | [R03] F5, [R12] § 6.1 |
| RND-8 | Fusion par secteur et visibilité précalculée : regrouper le décor statique en 10 à 20 secteurs par matériau, ne dessiner que les secteurs visibles depuis chaque portion de piste ; plan lointain au bout du brouillard | 40 à 70 % de triangles et d'appels en moins (inférence) ; attaque directement les 2 à 4 ms de parcours de scène mesurés par [R10] | plus de mémoire de géométrie ; popping si le brouillard ne couvre pas la limite | M | À faire | [R12] § 2.4 et 2.9, [R10] |
| RND-9 | Transformations statiques : `matrixAutoUpdate = false` sur le décor | Une part des 1,15 à 1,3 ms par image de recalcul de matrices | un objet oublié ne bouge plus | S | À faire | [R10], [R12] § 6.6 |
| RND-10 | Traînées des karts : un maillage instancié par type au lieu de 144 appels par kart (six joueurs « lasers » ≈ 860 appels avec transparence) | Supprime le pire cas d'appels en multijoueur | réécriture du module de traînées | M | À faire | [R03] F7 |
| RND-11 | Balancement des arbres dans le shader de sommets (aujourd'hui 52 à 114 envois de tampons et 56 à 83 kB par image) | Moins d'envois au GPU et d'allocation par image | correctif de shader à reporter lors de la montée | S–M | À faire | [R03] F9 |
| RND-12 | Deux niveaux de détail pour les arbres et la foule ; cylindres à 8–10 côtés au lieu de 28 (`seg()`) pour tout ce qui fait moins de 0,5 m de rayon | −80 à −150 k triangles [R03] ; « un tiers de la scène ou plus » sur Versailles [R15] | silhouettes plus anguleuses de près : garder 28 côtés pour les grands objets | S–M | À faire | [R03] F14, [R15] § 5.2 |
| RND-13 | Matériaux : Lambert en « légers », couleurs passées en couleurs de sommets pour descendre de 150–220 matériaux à moins de 40 | Moins de programmes à compiler, moins de changements d'état | aspect légèrement plus mat | M | À faire | [R03] F11, [R15] § 5.2 |
| RND-14 | Attributs quantifiés (entiers normalisés, index 16 bits) | Géométrie 16,8 → environ 8,5 Mo | l'aide de lecture `geo.js:126-131` doit suivre | M | À faire | [R03] F13 |
| RND-15 | Textures : enseignes d'un circuit dans un atlas 2048×1024, teintes par couleurs de sommets au lieu de copies de textures | Montmartre et Marseille tiennent environ 19 à 20 millions de texels contre 4 pour Versailles | la cause exacte n'a pas été tracée texture par texture | M | À faire | [R15] § 5.2, [R12] § 5 |
| RND-16 | Supprimer la géométrie jamais vue : grilles d'immeubles intérieures de l'Élysée et de Bourbon (environ 80 immeubles chacune), monuments hors d'atteinte ; treillis de sol dense dans la boucle seulement | Triangles et temps de construction rendus aux décors visibles | à coordonner avec la passe artistique (phase 8) | S–M | À faire | [R15] § 5.2 |
| RND-17 | Hygiène d'allocation dans la boucle (117 à 179 kB alloués par image en « détaillés ») : objets temporaires réutilisés, HUD mis à jour seulement au changement | Moins de pauses du ramasse-miettes | faible | S–M | À faire | [R10], [R12] § 6.4 |
| RND-18 | Effets CPU (`vfx.js`) passés en forme close sur GPU | Pas de gain aujourd'hui ; supprime un plafond | voir PAR-1 | M | À faire (les effets liés aux karts restent sur CPU ; seuls l'ambiance, la pluie et la célébration sont sur GPU) | [R03] F8 |

### Phase 4 — Règles de jeu, équilibrage, économie

**But.** Que le pilotage compte, que chaque candidat soit jouable, que les pièces aient un sens. Chaque tâche dépend d'une décision du § 1.2 ; la simulation sans affichage du rapport 05 (478 courses) sert de banc d'essai avant et après chaque changement.

| ID | Tâche | Gain attendu | Risque | Effort | Statut | Source |
|---|---|---|---|---|---|---|
| JEU-10 | Rééquilibrage des statistiques : vitesse 0,97–1,04, différences reportées sur accélération, tenue, poids, mini-turbo | Chaque candidat entre 8 et 28 % de victoires (aujourd'hui 0 à 55 %) | les candidats chers perdent leur avantage : à annoncer | M | À faire (D6) ; l'outil (curseurs de l'Atelier) est Fait | [R05] amélioration 6 |
| JEU-11 | Dérapage adouci : angle de glisse 0,35 → environ 0,15 rad, taux de virage minimal avec contre-braquage ≈ 0,5 rad/s | Un dérapage tient dans une courbe de 100 m de rayon | plus facile de charger en ligne droite : à coupler avec JEU-12 | S | Fait (D7) | [R07] idée 1 |
| JEU-12 | Mini-turbo chargé à l'angle tourné et non au temps, troisième palier | Fin de la charge contre un mur ; objectif « super mini-turbo » atteignable | faible | S | À faire (D7) | [R05] B5, amélioration 4 |
| JEU-13 | Virages : 3 à 4 points de contrôle par circuit pour quatre à six virages de 90 à 180° à 25–40 m de rayon | La boucle dérapage / turbo existe sur la piste (aujourd'hui 0 à 4 virages de plus de 30° par circuit) | touche le décor, l'IA et les temps : à faire avec la phase 8 | L | À faire (D7, D14) | [R05] amélioration 4, [R07] |
| JEU-14 | Écart entre les coups `min(1.6, 0.3 + 0.5 d)`, obstacles 12–15 s, « Langue de bois » bloque les ralentissements globaux, « Grand débat » ×0,75, plafond de 60 m pour « Amendement », alerte de projectile | Les coups se distinguent et se parent | à re-simuler | M | Fait (D8) | [R05] amélioration 7 |
| JEU-15 | Pas de pouvoir d'IA pendant les 15 premières secondes, 6 s d'immunité aux pouvoirs globaux | Environ 17 effets hostiles par course ramenés à un niveau lisible | faible | S | Fait (D8) | [R07] idée 3 |
| JEU-16 | Aspiration : entre 6 et 22 m derrière un kart pendant 1,2 s → ×1,06, puis élan ×1,25 pendant 0,5 s | Raison de rouler groupé | interaction avec l'élastique | S | Fait (D9) | [R05] amélioration 5 |
| JEU-17 | Départ canon : accélérer 0,6 à 0,25 s avant le feu → 1,2 s à ×1,5 ; accélérer plus de 1,5 s avant → 0,6 s de calage | Cinq premières secondes vivantes | faible | S | Fait (D9) | [R05] amélioration 8 |
| JEU-18 | Trois niveaux de difficulté, élastique exprimé en mètres | L'élastique actuel est sans effet (multiplicateurs 0,99–1,01) | à régler par simulation | M | Fait (D9) | [R05] amélioration 9 |
| JEU-19 | Rangées d'objets : combler le trou central (rangées à ±2,8 et ±8,4 m ; un seul objet sur un tour de Marseille en restant au centre) ; lignes distinctes | Le milieu de piste n'est plus puni | faible | S | À faire | [R07] |
| JEU-20 | Contre-la-montre avec fantômes, Grand Prix, tutoriel | Rejouabilité solo | dépend de JEU-2 et JEU-9 | L | À faire | [R05] amélioration 10, [R07] |
| JEU-21 | Sensation de vitesse : champ de vision qui s'ouvre, caméra à ressort, secousse, lignes de vitesse instanciées | Gain perçu important pour un coût quasi nul (inférence) | mal des transports : prévoir un réglage | S | À faire | [R12] § 7.3, [R07] idée « juice » |
| ECO-1 | Politibox : plancher ou garantie (une pièce ou une traînée toutes les 15 boîtes), traînées en boutique (1 500 à 4 000) | Fin du « 800 boîtes pour une traînée » | recalculer le temps de déblocage | S–M | Fait (D11) | [R05], [R08] |
| ECO-2 | Pièces de montée de niveau fixées à 150 ou comptées dans le plafond | Les niveaux 2 à 30 versent aujourd'hui 46 400 pièces, plus que la boutique entière | ralentit la progression honnête : compenser par ECO-1 | S | Fait (D11) | [R05] B6 |
| ECO-3 | Première victoire (110 pièces) contre boîte (120) : première boîte gratuite ou à 100 ; confirmation au-dessus de 400 pièces ; boucle quotidienne lisible | Première session sans frustration | faible | S | Fait en partie (D11) : première boîte offerte ; reste la confirmation d'achat | [R08] |
| ECO-4 | Parcours invité : gains gardés localement, bouton de création de compte aux trois culs-de-sac, statistiques d'un candidat verrouillé visibles | Conversion des invités | fusion des gains à l'inscription à sécuriser (voir SEC-9) | M | Fait en partie (D10) : reste les statistiques d'un candidat verrouillé | [R07], [R08] |

### Phase 5 — Mobile et interface

**But.** Lancer une course en un geste sur téléphone, lire tout sans zoomer, jouer à la manette.

| ID | Tâche | Gain attendu | Risque | Effort | Statut | Source |
|---|---|---|---|---|---|---|
| MOB-1 | Action principale collante en bas d'écran (« Démarrer », « Rejouer ») | Fin des 3 écrans de défilement avant de lancer | faible | S | À faire | [R08] |
| MOB-2 | Commandes tactiles : pavé de 200–220 × 96, objet sous le pouce gauche, dérapage à 88 px, pouvoir distinct, pause à 48 px ; deux doigts sur le pavé | Le pouce droit ne gère plus quatre boutons | à tester sur vrais téléphones | M | À faire | [R08] B10 |
| MOB-3 | Chevauchements HUD / commandes (pire cas : Pixel 5 en paysage) | Lisibilité en course | faible | S–M | À faire | [R08] B3 |
| MOB-4 | Formulaire d'inscription : règles affichées (3 et 6 caractères), Entrée qui valide le bon bouton, `autocomplete`, erreur visible en paysage | Création de compte sans échec muet | faible | S | À faire | [R08] B4, B5 |
| MOB-5 | Bouton Retour du navigateur géré par l'historique (aujourd'hui il quitte le jeu) | Navigation attendue sur Android | faible | S–M | À faire | [R08] B6 |
| MOB-6 | Cibles de 44 px, texte de 12 px minimum, bannière de note qui ne revient plus, boutique et garage avec aperçu collant et navigation | Accessibilité de base | faible | M | À faire | [R08] |
| UI-5 | `index.html` : `<!doctype html>` et `lang="fr"` (la page est en mode de compatibilité) ; retirer `user-scalable=no` | Rendu conforme, zoom possible | une mise en page qui dépendait du mode de compatibilité peut bouger | S | À faire | [R06] |
| UI-6 | Manette, gestion du focus au clavier, rouge d'erreur lisible (`#c8102e` à 3,1:1 → `#ff8a8a`) | Jouable sans souris | faible | M | À faire | [R06] |
| UI-7 | Budget de peinture : 7 `backdrop-filter` au-dessus du canevas, animation `box-shadow` de `.power.ready`, transitions de largeur | Moins de travail de composition par image sur téléphone | aspect des panneaux à revoir | S–M | À faire | [R06] |
| UI-8 | Garde-fou d'erreur React (aucun aujourd'hui) ; retirer `window.__kr.endRace` de la production | Une erreur n'affiche plus une page vide ; plus de fin de course forcée depuis la console | faible | S | À faire | [R06] |
| ADM-1 | Tableau de bord : statistiques par jour, détail d'un joueur, détail d'une course, filtres et tris, rejoindre une salle en cours, bannissement, crédit et débit de pièces, expérience, don et retrait de tout candidat, pièce ou traînée | — | — | — | Fait | [R09] § 4 |
| ADM-2 | Confirmations avant bannissement et fermeture de salle | — | — | S | Fait | [R09] |
| ADM-3 | Atelier : curseurs de statistiques par candidat, multiplicateur de temps de recharge, section « jeu global » (annonce, multiplicateurs d'expérience et de pièces), onglets, recherche, cartes repliables, export et import | L'équilibrage (D6) se règle sans déploiement | un réglage extrême peut casser une course : bornes côté serveur | L | Fait | [R09] § 5, fonctions 9, 11, 12, 17 |
| ADM-4 | Recherche bloquée en silence par le champ de montant, avec action sur le mauvais compte ; messages d'erreur qui disparaissent ; fermeture de salle sans trace ; Atelier dont la seule sortie est la sauvegarde | Fin du risque d'agir sur le mauvais joueur | faible | S–M | À faire (à vérifier après ADM-1 et ADM-3) | [R09] BUG-07, 08, 09, 11 |
| ADM-5 | Journal d'audit (qui, quand, quoi, motif) et registre des pièces | Toute intervention est traçable | schéma à ajouter | M | À faire | [R09] fonction 5, [R02] |
| ADM-6 | Courses marquées « touchées par l'administrateur » exclues des records | Classements propres | faible | S | À faire | [R09] BUG-14 |
| ADM-7 | Suite de la liste classée : mode spectateur, éditeur de règles de salle, éditeur d'économie, calendrier d'événements, gestion des circuits, modération (bannissement temporaire, par adresse), drapeaux de fonctions, panneau de santé, revue anti-triche, thèmes saisonniers | Exploitation au quotidien | — | L au total | À faire | [R09] § 7 |

### Phase 6 — Serveur, netcode et hébergement

**But.** Tenir plus de courses par cœur, diviser la bande passante, déployer sans couper les courses, puis sortir de la limite d'une course à la fois.

| ID | Tâche | Gain attendu | Risque | Effort | Statut | Source |
|---|---|---|---|---|---|---|
| SRV-1 | Remplacer le minuteur à 4 ms du worker par un `setTimeout` calé sur le prochain pas | Environ 11 ms de CPU par seconde de course, sur 36 à 65 | dérive du pas si mal calé | S | À faire | [R02] R-4, [R10] |
| SRV-2 | Drapeau « sans affichage » dans le moteur : ne plus calculer `setFromEuler` (5,1 %) ni `updateKartVisual` (2,7 %) côté serveur | Environ 8 % de la boucle | divergence client / serveur si le drapeau touche la physique | S–M | À faire | [R02] R-3 |
| SRV-3 | Limites mémoire des workers : `resourceLimits: { maxYoungGenerationSizeMb: 4, maxOldGenerationSizeMb: 64 }` (même réglage que SEC-11) | −27 à −35 Mo par course (422 → 282 à 315 Mo pour 4 courses) ; un worker qui dépasse rend une erreur au lieu de tuer le processus | ramasse-miettes plus fréquent | S | À faire | [R02] R-2 |
| SRV-4 | Workers préchauffés (un worker prêt avant la demande) | Retire les 141 ms d'import de chaque départ : le blocage d'environ 4 s sous 0,1 CPU tombe à environ 2,5 s | +55 à 85 Mo en permanence : à réserver à un hôte plus large | M | À faire | [R02] R-2 |
| SRV-5 | Gestionnaire `exit` des workers ; arrêt propre sur `SIGTERM` (fermeture des sockets avec le code 1012, attente de la fin des courses) | Un déploiement ne coupe plus une course ; un worker mort libère sa salle | faible | M | À faire | [R02] R-6, S-2 |
| SRV-6 | Moteur instanciable (`createRace()`) au lieu d'un état global : plusieurs courses par fil | Passe de 10–12 courses par cœur à plusieurs centaines sur la machine personnelle | gros remaniement du moteur partagé avec le client | L | À faire | [R02] R-2 |
| SRV-7 | Découper `server.js` (494 lignes) en modules statique, routeur, hub, présence, salles ; un seul `router.js` | Lisibilité et tests | faible | M | À faire | [R02] S-3, S-4 |
| SRV-8 | Migrations de schéma versionnées (le schéma s'exécute à chaque démarrage) ; récompenses en une transaction | Démarrage plus sûr | faible | M | À faire | [R02] S-6, S-7 |
| SRV-9 | Observabilité : journaux JSON, `/api/admin/metrics`, `/api/ready`, service Postgres dans l'intégration continue | On voit la charge réelle avant de décider de l'hébergement | faible | M | À faire | [R02] S-9 à S-11 |
| SRV-10 | Base : agrégats SQL et pagination par clé (à 100 000 comptes, la requête d'administration prend 419 ms et renvoie 11,5 Mo), index dont `pg_trgm`, purge des sessions, cache de session 30 à 60 s, `touchSeen` allégé, URL groupée de Neon, `statement_timeout` | Tableau de bord utilisable quand la base grossit | faible | M | À faire | [R02] D-1 à D-5 |
| SRV-11 | Historique des courses : tables `politikart_races`, `politikart_race_players`, `politikart_activity`, `politikart_samples`, `politikart_ledger`, `politikart_admin_log` | Base des pages « course » et « joueur », des graphiques et de l'audit | volume sur l'offre gratuite de Neon (1 Go) | M–L | À faire (ADM-1 en couvre la base) | [R02] |
| SRV-12 | Fichiers statiques : `keepAliveTimeout` à 65 s, manifeste lu au démarrage, fichiers `.map` non servis | Moins de coupures de connexion, 5,4 Mo de sources non publiés | faible | S | À faire | [R02] ST-2, ST-4, ST-5 |
| NET-0 | Mesurer avant de changer : latence, gigue, pertes, taille des instantanés par joueur réel | Base de comparaison | faible | S | À faire | [R14] étape 0 |
| NET-1 | Instantanés binaires quantifiés et en delta (seules les valeurs qui changent) | Débit divisé par 5 à 10 ; cible ≤ 6 kB/s par joueur ; les 5 Go de Render passent d'environ 31 à 250 heures-joueur et plus | version de protocole à gérer avec le service worker ; ne pas activer `permessage-deflate` sur Render (coût CPU) | M–L | À faire | [R02] R-5, [R14] étape 1, [R05] |
| NET-2 | Redondance des entrées, petit tampon d'entrées côté serveur, ajustement de la cadence du client | Moins de corrections visibles en cas de perte | faible | M | À faire | [R14] étape 2 |
| NET-3 | Lissage des karts distants (dessinés environ 190 ms en retard à 150 ms d'aller-retour, soit environ 8 m) | Dépassements et contacts plus justes à l'œil | extrapolation fausse dans les virages | M | À faire | [R14] étape 3, [R05] |
| NET-4 | Prédire côté client les objets et les contacts | Réactivité des coups | corrections visibles si mal fait | L | À faire | [R14] étape 4 |
| NET-5 | Enregistrement des courses côté serveur (pour rediffusion et revue anti-triche) | Outil d'administration | volume de stockage | M | À faire | [R14] étape 5 |
| HEB-1 | Client statique sur Cloudflare, un seul nom d'hôte, `/api` et WebSocket relayés vers Render | Titre et solo immédiats ; fichiers statiques hors des 5 Go | changement d'origine : sessions à préserver par redirection ; CSP `connect-src` ; SEC-18 | M | À faire (D2) | [R13], [R14] |
| HEB-2 | Pings de maintien en éveil limités aux heures de jeu | Multijoueur immédiat aux heures de jeu | zone grise des conditions de Render | S | À faire (D4) | [R02], [R13], [R14] |
| HEB-3 | Migration du serveur (machine personnelle ou VPS) : Docker Compose, Caddy, tunnel Cloudflare, déploiement bleu / vert, sauvegardes hors site, surveillance | Des dizaines de courses simultanées | exploitation à la charge du propriétaire ; débit montant | L | À faire (D3, D15) | [R02], [R14] |
| HEB-4 | Plus tard : passerelle + hôtes de course séparés avec ticket signé (HMAC) | Au-delà de 60 à 80 courses sur une machine | complexité | L | À faire | [R02] |

Écartés par les rapports : le « rollback » (rejouer la simulation en arrière, inadapté à ce jeu), la compensation de latence (inutile ici), les Durable Objects de Cloudflare pour la boucle de course (réécriture, environ 2 heures de course par jour gratuites), la migration vers un cadriciel comme Colyseus (s'inspirer de sa conception suffit), Redis, `node:cluster` [R02, R14]. WebTransport reste optionnel : immature dans Node, et seul WebSocket passe sur Render et Cloudflare aujourd'hui [R14].

### Phase 7 — Montée de Three.js

Voir § 3.4 pour le détail des étapes. Tâches du backlog : MOT-0 (captures de référence et mesures sur deux téléphones), MOT-1 (r128 → r151), MOT-2 (r151 → r188 en apparence de compatibilité, livrable), MOT-3 (couleurs et lumières correctes), MOT-4 (performance WebGL : `compileAsync`, regroupement, ombres en cascade), MOT-5 (palier WebGPU optionnel). Toutes sont **À faire** et soumises à D1. À placer après la phase 3 et après l'intégration des cinq chantiers en cours, pour ne pas monter de version pendant que cinq branches touchent le moteur.

### Phase 8 — Particules GPU et passe artistique par circuit

**But.** Que chaque circuit soit reconnaissable depuis le siège du pilote, et que l'ambiance (confettis, brume, embruns) ne coûte rien au processeur. Le détail par circuit est au § 6.

| ID | Tâche | Gain attendu | Risque | Effort | Statut | Source |
|---|---|---|---|---|---|---|
| PAR-1 | Système de particules sans état : quads instanciés dont tout le mouvement est calculé dans le shader de sommets à partir d'une graine et d'un temps `uTime` ; un appel par système, aucun travail JavaScript par image | 1 à 4 ms de CPU épargnés et 10 à 50 fois plus de particules possibles sur ordinateur (inférence [R12]) ; budgets : ≤ 8 000 instances et ≤ 8 appels d'ambiance en « détaillés », ≤ 2 500 et ≤ 6 en « légers » | surcouches transparentes (brume, fumée) : plafonner à environ 1,5 écran de recouvrement | M | Fait | [R12] § 1.1, [R15] § 4.1, [R03] F8 |
| PAR-2 | Système d'ambiance par circuit (deux systèmes par circuit d'abord : confettis et flashs, tracts et brume, fontaines et lucioles, feuilles et pigeons, embruns et goélands) | Identité de chaque circuit | voir PAR-1 | M | Fait | [R15] § 4.2 et § 7 |
| PAR-3 | Célébration d'arrivée (feux d'artifice, canons à confettis) | Moment de fin de course | budget global ≤ 9 000 instances et ≤ 10 appels au pire moment (pluie + arrivée) | S–M | Fait | [R15] § 4.3 |
| PAR-4 | Reste des systèmes globaux : pluie en volume attaché à la caméra, lignes de vitesse, flashs et drapeaux de foule, échappement, étincelles de dérapage étirées, scintillement des urnes ; atlas unique 512² | Ambiance complète | faible | M | À faire | [R15] § 4.3, [R12] § 7.4–7.5 |
| ART-1 | Corrections globales qui touchent chaque image : ciel en shader (fin des étoiles baveuses et des bandes), texture de barrière, banderole d'arrivée lisible dans les deux sens (deux plans dos à dos), plafonds d'albédo (Versailles, Marseille) | Défauts 3, 4, 5 et 7 de la liste artistique | faible | M | À faire | [R15] § 2 et § 7 |
| ART-2 | `spreadDecor` sans étirement (le château de Versailles fait 909 × 49 m), monuments à l'échelle réelle, silhouettes lointaines dédiées | Défaut 2 | chaque décor étiré doit être repositionné | M | À faire | [R15] § 2.2–2.3 |
| ART-3 | Shader d'eau partagé et découpe du terrain sous l'eau ; reconstruction de la rive de Marseille | Défauts 1 et 6 | reprise de `shapeGround` | M–L | À faire | [R15] § 3.2, 3.5 |
| ART-4 | Une vue d'axe et une traversée de monument par circuit | Le monument est sur la trajectoire | modifie le tracé : à faire avec JEU-13 | L | À faire (D14) | [R15] § 2.2, § 3 |
| ART-5 | Murs de rue : rangées de Montmartre, front de quai de Marseille, bosquets de Versailles ; différencier Élysée et Bourbon | Fin des « pavillons sur une pelouse » | budget de triangles : dépend de RND-8 et RND-12 | L | À faire | [R15] § 3 |
| ART-6 | Sol à plusieurs matières (mélange de 3 à 4 textures par un masque), brouillard de hauteur, anneau d'horizon | Fin du plan unique texturé | correctifs de shader à reporter à la montée | M | À faire | [R15] § 2.4, 2.6 |
| ART-7 | Aspect de nuit : fenêtres à faux intérieurs, projecteurs sur les monuments, halos de lampes renforcés (opacité 0,35 → 0,6, rayon 7 → 10 m), reflets étirés sur route mouillée, flou lumineux optionnel au quart de résolution | La nuit devient l'identité des cinq circuits | coût de remplissage sur téléphone : réservé à « détaillés » | L | À faire (D14) | [R15] § 2.5, [R12] § 4 et 7.7 |
| ART-8 | Occlusion ambiante précalculée dans les couleurs de sommets à la fusion (`geo.js`) | Relief des façades sans coût à l'exécution | allonge la construction : à faire dans le Worker (CHG-9) | M | À faire | [R15] § 2.5, [R12] § 3.1 |
| ART-9 | « Légers » reconstruit comme version simplifiée des mêmes lieux (mêmes silhouettes, mêmes murs de rue en façades plates) | Aujourd'hui « légers » retire presque toute l'identité de Versailles, Montmartre et Marseille | — | L | À faire | [R15] § 5.3 |

### Phase 9 — Architecture du front-end et tests (en continu)

**But.** Pouvoir modifier le jeu sans casser le reste, et le prouver vite.

| ID | Tâche | Gain attendu | Risque | Effort | Statut | Source |
|---|---|---|---|---|---|---|
| FE-1 | `useUiSelector` : un écran ne se relance que si la tranche d'état qu'il lit change | Fin des 8 à 12 écrans relancés à chaque `set()` (12 à 235 ms mesurés par changement) | faible | M | À faire | [R06] |
| FE-2 | Ne monter les écrans d'administration que lorsqu'ils sont affichés | 3 895 à 6 117 nœuds DOM en moins à réconcilier | faible | S | À faire | [R06] |
| FE-3 | Découper `store.ts` (1 086 lignes, environ 70 actions) en tranches ; découper `game.js` en `loop/*` | Prérequis de CHG-8 | remaniement large | L | À faire | [R06] |
| FE-4 | Contrats typés partagés client / serveur (`packages/shared`) | Les messages réseau ne divergent plus | faible | M | À faire | [R06] |
| TST-1 | Horloge de test pour les tests de bout en bout (`advance`, `until`, `drive('autopilot')`, `seed`) à la place des 25 `waitForTimeout` | Tests stables et rapides | faible | M | À faire | [R06] |
| TST-2 | Relancer les suites sur une machine calme : interface 542 réussis / 0 échec ; moteur 1 135 réussis / 100 échecs / 20 ignorés sur machine chargée (délais dépassés et échecs en cascade, pas 100 défauts) ; la suite moteur coûte environ 9 minutes de CPU | Savoir ce qui échoue vraiment | — | S | À faire | [R06] |
| TST-3 | Captures de référence par circuit (aussi étape 0 de la montée de Three.js) ; test de non-fuite sur 4 courses ; simulations d'équilibrage en intégration continue | Filet pour les phases 3, 4, 7 et 8 | temps d'intégration continue | M | À faire | [R11], [R03], [R05] |

---

## 5. Hébergement

### 5.1 Ce dont le serveur a besoin

Le serveur fait trois choses : servir les fichiers du client, répondre à l'API (comptes, boutique, administration) et simuler les courses multijoueur. La simulation est de l'arithmétique sur six à douze karts à 60 pas par seconde, dans un fil d'exécution par course. **Rien de cela n'utilise une carte graphique** : tout l'affichage 3D est calculé par le navigateur de chaque joueur. Une machine « CPU seulement » comme le serveur personnel de 24 Go convient donc parfaitement ; la liste de ce que 24 Go apportent, dressée par le rapport 14, se termine par « pas dans la liste : du rendu côté serveur ou quoi que ce soit de GPU » [R02, R14].

Ce qui compte pour ce serveur, dans l'ordre : le temps CPU garanti (36 à 65 ms par seconde de course), la mémoire (55 à 95 Mo par course avec le code actuel), le débit montant (44 à 65 kB/s par joueur aujourd'hui) et la distance aux joueurs français [R02, R05, R10].

### 5.2 Les trois options

Les latences sont des estimations du rapport 14, pas des mesures. Les capacités viennent du rapport 02 (émulation pour Render).

| | A. Rester sur Render gratuit | B. Client statique sur Cloudflare, serveur inchangé | C. Serveur sur la machine personnelle de 24 Go |
|---|---|---|---|
| Coût mensuel | 0 $ | 0 $ pour Cloudflare (les requêtes de fichiers statiques sont gratuites et illimitées ; le relais `/api` et WebSocket par un Worker compte dans 100 000 requêtes par jour, une par connexion). Un nom de domaine personnalisé est nécessaire ; son prix n'est pas chiffré par les rapports. | 0 € de plus pour la machine. Stockage de sauvegardes hors site à prévoir (non chiffré). |
| Courses simultanées jouables | 1, 2 en mode dégradé (limite : CPU) | Identique pour le multijoueur. Le solo ne dépend plus du serveur pour s'afficher. | Environ 10 à 12 par cœur avec le code actuel ; le fil principal sature vers 60 à 80 courses ; plusieurs centaines après SRV-6 et NET-1. Nombre de cœurs inconnu. |
| Latence pour un joueur français | Francfort, environ 10 ms | Fichiers servis depuis le point de présence de Paris ; multijoueur inchangé | Inconnue : à mesurer. 2 à 6 ms si la machine est en France. |
| Disponibilité | Dort après 15 minutes sans trafic, réveil d'environ une minute, redémarrages possibles à tout moment, pas de disque | Le titre s'affiche tout de suite ; seul le multijoueur attend le réveil | Toujours allumée, mais machine unique : une panne arrête tout. Garder `render.yaml` en secours et basculer par le DNS. |
| Charge d'exploitation | Nulle | Faible : un déploiement statique de plus, un ordre de déploiement (serveur d'abord, client ensuite) | À la charge du propriétaire : mises à jour du système, pare-feu, sauvegardes, surveillance, astreinte de fait |
| Limites dures | 5 Go de bande passante par mois (environ 31 heures-joueur à 45 kB/s, fichiers statiques compris), suspension sans carte bancaire ; 750 heures d'instance | Les fichiers statiques sortent du quota de 5 Go ; le trafic de course y reste | Débit montant de la ligne : environ 40 Mbit/s pour 100 joueurs au débit actuel. Derrière un tunnel Cloudflare, WebSocket passe mais pas l'UDP (donc pas de WebTransport). |
| Travail à faire | Aucun | HEB-1, SEC-18, contrôle de version client / serveur | HEB-3 : Docker Compose, Caddy, tunnel ou DNS relayé, construction d'image et déploiement par SSH, arrêt propre sur `SIGTERM` avec délai de grâce |

Options intermédiaires relevées par les rapports [R02, R14] :

| Offre | Prix relevé | Capacité | Remarque |
|---|---|---|---|
| Render Starter | 7 $ par mois | 0,5 CPU, 512 Mo : environ 5 courses, limite mémoire | Plus de mise en veille. La bande passante reste à 5 Go par mois sur l'espace Hobby, puis 0,15 $ par Go. |
| OVH VPS-1 (gamme 2027) | à partir de 3,81 € par mois | 2 cœurs, 4 Go, France, environ 4 ms | Recommandation « meilleur petit prix toujours allumé » du rapport 14 ; administration à faire soi-même. |
| OVH VPS-4 | 19,96 € par mois | 8 cœurs, 24 Go | Équivalent loué de la machine personnelle. |
| Fly.io, machine partagée 512 Mo | environ 3,7 à 4,5 $ par mois | 1 cœur partagé, bridé | Francfort ; UDP disponible. La région de Paris ferme en 2027. L'existence d'une allocation gratuite est incertaine (voir § 8.2, arbitrage n° 7). |
| Hetzner CAX11 / CX23 | 6,49 € / 5,99 € | 2 cœurs, 4 Go | Nuremberg, environ 18 ms ; en rupture de stock au moment du relevé. |
| Oracle « Always Free » A1 | 0 $ | réduit à 2 cœurs et 12 Go | Risque de reprise de la machine par la politique de l'offre. |
| Koyeb | 29 $ + calcul | — | Plus d'offre gratuite pour les nouveaux comptes (arbitrage n° 6). |
| Cloudflare Durable Objects | 0 $ (environ 2 heures de course par jour) ou 5 $ | 1 isolat, 128 Mo | Demande une réécriture : écarté pour la boucle de course. |

Fermés ou en fin de vie d'après le rapport 14 : Hathora (fermé en mai 2026), Deno Deploy (arrêt en avril 2027).

### 5.3 Recommandation

**Maintenant : option B, sans rien payer d'autre qu'un nom de domaine.** Dans l'ordre :

1. Passer le client sur Cloudflare (Workers avec fichiers statiques) derrière un seul nom d'hôte ; un Worker d'une dizaine de lignes relaie `/api/*` et l'ouverture du WebSocket vers Render. Un seul nom d'hôte évite le CORS et permet de garder un cookie de session de première partie [R13, R14].
2. Dès la page d'accueil, appeler `/api/kr` pour commencer à réveiller Render pendant que le joueur est dans les menus, afficher « réveil du serveur… » et laisser jouer en solo (CHG-5, en cours) [R14].
3. Vérifier `Origin` à l'ouverture du WebSocket (SEC-18) : les navigateurs n'appliquent aucune politique d'origine aux WebSockets, donc sans ce contrôle n'importe quel site peut ouvrir un socket au nom d'un joueur connecté [R14].
4. Contrôle de version : le client envoie l'empreinte du build et le numéro `PROTOCOL` ; en cas d'écart le serveur répond « recharger ». `index.html` en `no-cache`, fichiers hachés en `immutable`. Déployer le serveur d'abord (en acceptant les versions N et N−1 quelques minutes), le client ensuite [R14].
5. Préserver les sessions : le jeton est dans `localStorage`, propre à chaque origine. Les joueurs qui arrivent sur le nouveau nom seront déconnectés ; garder l'ancienne adresse `onrender.com` en redirection et prévenir [R13].
6. Passer aux instantanés binaires en delta (NET-1) : c'est ce qui desserre le quota de 5 Go [R14].
7. Pings de maintien en éveil seulement si D4 est accepté, et seulement aux heures de jeu.

**Quand le jeu grandit** — signaux : plus d'une salle en même temps le soir, quota de 5 Go atteint avant la fin du mois, ou saccades mesurées (écart p99 entre instantanés au-dessus de 100 ms) ; ces seuils sont une proposition de ce plan, pas des rapports :

- Si la machine personnelle est en Europe, avec une adresse publique ou un tunnel et un débit montant suffisant : option C. Recette du rapport 14 : Debian ou Ubuntu durci, pare-feu `ufw`, Docker Compose (`politikart`, `caddy`, `cloudflared` ou DNS relayé, surveillance par Uptime Kuma et Netdata), construction de l'image par GitHub Actions vers GHCR et déploiement par SSH, arrêt propre sur `SIGTERM`. Le rapport 02 ajoute un déploiement bleu / vert derrière Caddy et `TRUST_PROXY: "2"`. Éviter les mises à jour automatiques d'image de type Watchtower [R02, R14].
- Sinon : OVH VPS-1 avec la même recette, ou Render Starter si le propriétaire ne veut aucune administration (environ 10 ms de plus, que les joueurs ne remarqueront pas selon le rapport 14).

Les deux rapports donnent des délais de grâce différents à l'arrêt (`stop_grace_period` de 15 minutes pour [R02], 6 minutes pour [R14]). Une course dure environ 2 minutes 20 et une salle peut attendre un retardataire jusqu'à 12 minutes aujourd'hui : prendre 15 minutes tant que SAL-4 (compte à rebours de fin) n'est pas fait, 6 minutes ensuite.

À vérifier avant toute migration, car aucun rapport n'a pu le faire : le modèle CPU réel de Render (l'émulation par cgroup est une estimation), si une connexion WebSocket ouverte maintient l'instance éveillée, et le nombre de cœurs, l'emplacement et le débit montant de la machine personnelle [R02].

### 5.4 Base de données

Neon gratuit : 100 heures de calcul par projet et par mois, 1 Go de stockage, mise en veille après 5 minutes d'inactivité (non désactivable), reprise « typiquement en quelques centaines de millisecondes ». 100 heures ne couvrent pas un mois entier allumé : laisser la base dormir, ne pas la maintenir éveillée ; aucune requête dans la boucle de course ; une requête de réchauffement à la première ouverture du salon [R14].

Les rapports divergent sur la base en cas de migration : le rapport 02 recommande un Postgres 17 local comme base de production, avec sauvegarde nocturne chiffrée hors site et Neon pour les essais de restauration ; le rapport 14 recommande de garder Neon pour les comptes et de n'utiliser un Postgres local que pour l'analytique et les enregistrements. Ce plan retient l'approche du rapport 14 pour commencer : la machine est un point de défaillance unique et le rapport 14 conseille explicitement de garder la base hors de la machine ; le passage au Postgres local devient raisonnable quand une restauration depuis la sauvegarde hors site a été testée (décision D15).

---

## 6. Passe cartes et qualité visuelle

Revue faite sur images fixes (16 vues de pilote par tour, vues de dessus), rendu logiciel. Le « popping » (objets qui apparaissent brusquement) n'a pas pu être jugé sur des images fixes. Aucun objet flottant ni scintillement de surfaces n'a été vu sur la route elle-même [R15].

### 6.1 Problèmes communs aux cinq circuits

| Problème | Constat | Remède global |
|---|---|---|
| Le monument n'est jamais sur la trajectoire | Élysée : palais à environ 450 m de la route la plus proche, derrière un mur continu d'immeubles, visible dans 0 vue sur 16. Versailles : château à 130 m de l'allée sud, bande grise sur l'horizon dans 2 vues sur 16. Montmartre : Sacré-Cœur à 280 m hors de la boucle, quelques pixels dans 1 vue sur 16. | Trois outils par coût croissant : une ligne droite qui vise le monument (placé 120 à 200 m après le virage, à l'échelle 1,5 à 2) ; une traversée de l'enceinte du monument ; une silhouette lointaine dédiée, non soumise au brouillard (200 à 600 triangles). |
| Élysée et Bourbon sont la même carte | Même couloir haussmannien sur dix vues de douze pour Bourbon | Différencier par les types de rue et par l'eau (voir § 6.3 et 6.4). |
| Montmartre et Marseille : des pavillons sur une pelouse | Maisons détachées à 20–40 m les unes des autres | Murs de rue continus. |
| Tout repose sur un seul plan texturé | Une seule texture de sol ; pelouse entre trottoir et vitrines à Paris | Sol à plusieurs matières (3 à 4 textures mélangées par un masque, bruit à 40 m et 300 m) ; règle pour les trois circuits urbains : pavé du trottoir à la façade, pas de pelouse. |
| Décors étirés | `spreadDecor` applique une échelle (4,5 ; 1 ; 4,5) : château de 909 × 49 m, cour de l'Élysée en place d'armes de 196 m | Écarter les positions sans changer l'échelle ; répéter des modules de 20 à 30 m pour les pièces longues. |
| Valeurs et couleurs | Versailles surexposé (route, sol et ciel à la même valeur presque blanche), herbe fluo à Marseille, nuit plate | Aucun albédo de sol ou de route au-dessus de 0,75 de luminance ; gravier de Versailles `#cdbb8c`, garrigue de Marseille `#8f9a5a`. |
| Ciel | Étoiles en taches baveuses, bandes dans le dégradé | Dôme en shader : dégradé à trois arrêts, halo de soleil ou de lune, étoiles procédurales ; un appel, aucune texture. Nuages en 8 à 12 panneaux instanciés. |
| Route et bords | Rayures de barrière baveuses (interpolation de couleurs de sommets) ; talus uni contre le sol texturé, bande bicolore sur tout le tour | Texture rayée 64×16 ; modules de barrière variés par section ; couche de marquages (grille, flèches, passages piétons) ; chaussée visuellement rétrécie à 16–20 m sans toucher à la largeur physique. |
| Portique d'arrivée | La banderole « DÉPART · ARRIVÉE » se lit à l'envers à l'approche (un seul plan double face) ; même défaut sur le panneau « OFFICIEL » | Deux plans dos à dos ; en faire une pièce de décor (arche, drapés, bandeau défilant, canons à confettis). |
| « Légers » perd le lieu | Presque toute l'identité de bord de route disparaît à Versailles, Montmartre et Marseille | Reconstruire « légers » comme version simplifiée des mêmes lieux (ART-9). |

**Recette d'éclairage proposée, sans ajouter de lumière** (le jeu garde ses trois lumières) : étendre le lot de quads lumineux additifs des lampes aux vitrines, terrasses et projecteurs de monuments ; halos de lampes au sol portés de 0,35 à 0,6 d'opacité et de 7 à 10 m de rayon, teinte chaude `#ffcf80` ; faux rebond par un dégradé de couleurs de sommets sur les façades, calculé à la fusion ; la nuit, ombres bleues et rebond chaud, lune en lumière principale avec un disque visible ; pas de mappage tonal ACES sur la course (la décision DEC-043 du projet garde l'ancien pipeline), d'où les plafonds d'albédo [R15].

**Climat signature par circuit** (décision D14) [R15] :

| Circuit | Signature | Variante |
|---|---|---|
| Élysée | nuit (dîner d'État, palais illuminé) | heure dorée |
| Bourbon | crépuscule (heure bleue sur la Seine) | nuit |
| Versailles | heure dorée (longues ombres sur les parterres) | nuit (Grandes Eaux nocturnes, feux d'artifice) |
| Montmartre | nuit (lampes, néons de cabaret) | crépuscule |
| Marseille | heure dorée (coucher de soleil sur la mer) | midi |

Le guide des techniques de rendu traite la palette nocturne de l'hémicycle comme l'aspect de course ; la revue artistique constate que les circuits se courent surtout de jour. Le plan suit la revue artistique, qui a regardé les images (arbitrage n° 14).

### 6.2 L'Élysée — Faubourg Saint-Honoré

**Constat.** Un canyon haussmannien continu sur tout le tour. Les façades sont le meilleur élément du jeu (assises de pierre, balcons, mansardes, stores), mais c'est une façade, une hauteur, une couleur répétées sur 5 km ; les vitrines sont des rectangles noirs le jour, crème la nuit. Le palais, la cour, le jardin, l'hélicoptère et la place Beauvau existent au milieu de la boucle, où personne ne passe ; la cour n'est pas éclairée la nuit [R15].

**Passe proposée.**

1. Faire passer le tour par le palais : entre f ≈ 0,27 et 0,40 (portion déjà en terrasse à 8 m), grille du Coq en portail au-dessus de la route, traversée de la cour d'honneur sur pavés entre deux haies de gardes républicains, passage le long de la façade illuminée, sortie par la grille du jardin devant l'hélicoptère. Palais aux proportions réelles (façade de 110 m, cour de 60 × 50 m).
2. Casser le canyon en quatre types de rue : Faubourg de luxe, avenue plantée à terre-plein, place Beauvau en vraie place traversée, rue de service étroite. Varier la hauteur (4 à 7 étages), trois teintes de pierre, toits en zinc ou en ardoise, une rupture tous les 150 à 250 m.
3. Aspect de nuit : palais illuminé, vitrines à faux intérieurs (un matériau partagé qui simule une pièce en parallaxe, atlas 256²), 30 à 40 % des appartements allumés en trois températures de couleur, asphalte mouillé avec reflets de lampes, gyrophares du cortège.

**Particules d'ambiance** (instances en « détaillés » / « légers ») : confettis tricolores 2 500 / 700 ; serpentins 60 / 20 ; flashs de presse 150 / 60 ; gyrophares 24 / 12 ; jets de fontaine 300 / 0 [R15].

### 6.3 Palais Bourbon — Quais de Seine

**Constat.** La Seine est bien faite (eau, ponts, bateau-mouche, péniches, bouquinistes) mais se trouve à 100–200 m de la ligne de départ, de l'autre côté d'une pelouse : depuis le kart, c'est un trait bleu derrière des arbres. Les deux « ponts » du tour sont des bosses entre des pylônes au-dessus de l'herbe. Le tunnel est le seul moment distinctif et fonctionne, avec des murs sans texture. Vu de dessus, le terrain traverse la rivière à l'ouest du pont de la Concorde [R15].

**Passe proposée.**

1. Mettre la route sur l'eau : rivière ramenée au bord de la chaussée sur toute la ligne droite du quai (f ≈ 0,93 à 0,10), parapet à 3 m, eau 4 m plus bas, rive opposée à 180 m. Faire traverser la Seine deux fois : les deux bosses (f 0,20 et 0,90) deviennent de vrais ponts (Alexandre-III, Concorde).
2. Faire de l'Assemblée le monument d'axe : colonnade de 12 colonnes au bout du pont de la Concorde, éclairée par le bas au crépuscule.
3. Rivière à l'heure bleue : shader d'eau partagé avec Marseille et Versailles (deux cartes de normales qui défilent, mélange de Fresnel entre une couleur profonde et la couleur d'horizon du ciel, scintillement, écume sur les rives, faux reflets de lampes étirés ; pas de rendu dans une texture) ; découpe du terrain sous la nappe d'eau pour supprimer les percées.
4. Tunnel : carrelage, bandeaux au sodium, rais de lumière aux portails. Remplacer la moitié des rangées haussmanniennes par des fronts de quai (façade de la gare d'Orsay, ministère derrière ses grilles, promenade de platanes sans immeuble côté rivière).

**Particules d'ambiance** : tracts volants 1 200 / 300 ; étincelles de marteau sur les marches 200 / 80 ; brume de rivière 120 / 0 ; sillages 160 / 60 ; poussières du tunnel 300 / 0 ; pigeons 80 / 30 [R15].

### 6.4 Versailles — Jardins du Congrès

**Constat.** Le circuit le plus faible visuellement : une route crème de 34 m sur un sol crème sous un ciel pâle. Le château est une dalle grise de 909 m au toit cassé, noyée dans le brouillard. Le tapis vert est un rectangle uni ; Latone et Apollon sont des disques blancs sur du gravier nu. Les terrasses à balustrades et le labyrinthe de haies sont réussis et doivent servir de modèle [R15].

**Passe proposée.**

1. Corriger les valeurs d'abord : gravier `#cbb98a` (route) et `#d6c79c` (allées) ; tout ce qui n'est pas allée devient pelouse (`#5d8a3c`), haie taillée ou mur de bosquet.
2. Border les allées de bosquets : modules de haie instanciés (20 m de long, 9 m de haut, 12 triangles) des deux côtés sur 70 % du tour, ouverts sur les pièces maîtresses. Cela règle aussi l'échelle, cache la plaine vide et donne un repère de vitesse.
3. Reconstruire le château à l'échelle (220 m de large, 25 m de haut, 17 fenêtres en arcade de la galerie des Glaces) et faire passer la ligne droite sud (f ≈ 0,42 à 0,58) à 40 m sous sa façade, entre les deux miroirs d'eau.
4. Bassins en eau réelle (shader partagé), jets en particules, Grand Canal en nappe de 1,5 km ; projection triplanaire sur haies, pelouses et murs ; bandes de tonte sur le tapis vert ; ornières plus sombres sur la trajectoire.

**Particules d'ambiance** : jets de fontaine 3 000 / 800 ; brume d'embruns 150 / 0 ; lucioles 600 / 200 ; pétales 800 / 200 ; poussière de gravier 200 / 0 ; feux d'artifice sur le canal 1 500 / 500 [R15].

### 6.5 Montmartre — La Butte

**Constat.** Une bonne matière mal disposée : les crépis, les volets et la rue en terrasse avec marches et rampes sont « la meilleure rue du jeu », mais l'essentiel du tour longe des maisons de deux étages détachées sur une pelouse. Le Sacré-Cœur est un point ; la nuit, lui et les maisons ne sont pas éclairés. La place du Tertre est un rectangle sombre à côté de la route. Chaque pavé fait environ 1 m et la route est large comme une avenue. Aucun virage de plus de 30° sur ce circuit [R05, R15].

**Passe proposée.**

1. En faire un village de colline : rangées continues des deux côtés pour la montée (f 0,08 à 0,30) et la descente (f 0,47 à 0,84), maisons de 3 à 5 étages et de 6 à 9 m de façade qui montent en gradins avec la route ; chaussée visuellement réduite à 12 m ; rues en escalier à angle droit avec leurs chaînes de lampes.
2. Mettre la basilique au-dessus de la rue : le dernier raidillon (f 0,24 à 0,30) vise le Sacré-Cœur à 150 m et 50 m au-dessus, illuminé la nuit ; la route tourne ensuite sur le parvis avec la vue sur Paris. Dômes agrandis de 1,4.
3. Traverser la place du Tertre (f 0,30 à 0,42) : parasols et chevalets des deux côtés, terrasses, guirlandes lumineuses, manège ; moulins en repères de virage dans la descente.
4. Pavés à l'échelle (rangée de 0,15 à 0,2 m), reflets mouillés la nuit ; lanternes murales tous les 15 m, 40 % de fenêtres allumées, néons.

**Particules d'ambiance** : feuilles mortes 1 500 / 400 ; pigeons qui s'envolent à l'approche d'un kart 200 / 80 ; fumées de cheminée et de café 250 / 60 ; guirlandes scintillantes 400 / 150 ; insectes autour des lampes 300 / 0 ; croquis volants 150 / 50 [R15].

### 6.6 Marseille — Vieux-Port

**Constat.** Une pelouse vert citron avec des villas, des palmiers et des pins parasols. Le port est un bassin rectangulaire à 190 m de la ligne de départ. **La rive ouest est cassée** : les nappes de mer et le terrain s'interpénètrent par grandes plaques, des immeubles et des rochers ont les pieds dans l'eau, des triangles bleus traversent l'herbe. C'est le défaut n° 1 de la liste artistique. Les palmiers sont six planches vertes sur un bâton [R15].

**Passe proposée.**

1. Reconstruire le rivage d'une seule pièce : passe « niveau de la mer » dans `shapeGround` qui abaisse le treillis à −3 m partout où l'on est du côté mer d'un contour dessiné à la main, avec une rampe de plage ou de rocher de 20 m ; une seule nappe de mer à y = 0 jusqu'à l'horizon ; aucun bâtiment là où le terrain est sous 1 m.
2. Quai du Port contre la bordure (f 0,93 à 0,28) : eau au ras de la route, bollards et chaînes, pointus et voiliers amarrés à 6 m avec les mâts au-dessus de la piste, l'Ombrière en miroir au-dessus de la route ; en face, un front continu de cinq étages ocre, rose et jaune ; grande roue en repère de virage.
3. Corniche en route de falaise avec la Bonne Mère au-dessus : balustrade blanche, falaise calcaire de 18 m, mer jusqu'à l'horizon avec le château d'If et le Frioul ; Notre-Dame de la Garde à l'échelle 1,5 et à moins de 250 m du point le plus haut.
4. Sol en garrigue olive, calcaire clair, aucune pelouse saturée ; palmiers à 10–12 palmes courbes, pins à couronne aplatie ; Le Panier en massif de fond de 2 à 3 k triangles.

**Particules d'ambiance** : embruns sur la Corniche 1 200 / 300 ; goélands 150 / 50 ; poussière et aiguilles de pin du mistral 1 000 / 300 ; scintillement du soleil sur l'eau 800 / 250 ; fanions de mâts 80 / 30 ; fumées de terrasse 120 / 40 [R15].

### 6.7 Ordre de travail de la passe artistique

Ordre proposé par la revue [R15], que ce plan reprend dans la phase 8 :

1. Corrections globales qui touchent chaque image : ciel en shader, texture de barrière, banderole, plafonds d'albédo, découpage des rubans (RND-1, en cours), cylindres simplifiés, liste réduite d'objets qui projettent une ombre.
2. `spreadDecor` sans étirement, monuments à l'échelle, silhouettes lointaines.
3. Rivage de Marseille et shader d'eau partagé (qui répare aussi la Seine).
4. Une vue d'axe et une traversée par circuit.
5. Murs de rue : rangées de Montmartre, front de quai de Marseille, bosquets de Versailles ; différenciation Élysée / Bourbon.
6. Module d'ambiance et atlas de particules, deux systèmes par circuit puis le reste (en cours).
7. Aspect de nuit : fenêtres à faux intérieurs, projecteurs, reflets de route mouillée, flou lumineux optionnel.
8. « Légers » reconstruit comme version simplifiée des mêmes lieux.

Répartition cible des triangles par image en « détaillés » : route et sol 30 k ; murs de rue et accessoires à moins de 150 m 90 k ; monument en vue 25 k ; masses à mi-distance 20 k ; foule et vie 25 k ; karts et objets 30 k [R15].

---

## 7. Glossaire et références

### 7.1 Glossaire

| Terme | Définition en une ligne |
|---|---|
| Appel de dessin (draw call) | Un ordre envoyé au GPU pour dessiner un lot de triangles avec un matériau ; leur nombre pèse sur le processeur autant que sur le GPU. |
| Atlas | Une seule grande texture qui regroupe plusieurs petites images, pour éviter de changer de texture entre deux appels. |
| `BatchedMesh` | Objet de Three.js récent qui dessine plusieurs géométries différentes partageant un matériau en un seul lot, avec élimination par objet. |
| Brotli, zstd | Deux algorithmes de compression des fichiers envoyés au navigateur ; brotli est déjà utilisé et reste le meilleur sur ce build. |
| CDN (réseau de diffusion de contenu) | Réseau de serveurs proches des joueurs qui servent les fichiers statiques ; ici Cloudflare. |
| cgroup | Mécanisme Linux qui limite le CPU et la mémoire d'un processus ; utilisé pour émuler l'offre gratuite de Render. |
| `compileAsync` | Fonction de Three.js récent qui compile les shaders sans bloquer l'affichage. |
| CORS | Règles du navigateur qui encadrent les requêtes d'un site vers un autre nom d'hôte ; évitées en servant tout sous un seul nom. |
| CSP | En-tête qui liste les origines auxquelles la page a le droit de se connecter. |
| Delta (instantané en delta) | Message réseau qui ne contient que ce qui a changé depuis le dernier état reçu. |
| Démarrage à froid | Temps de réveil d'une instance endormie (environ une minute sur Render gratuit). |
| Élastique (rubber-banding) | Aide qui accélère les karts en retard et ralentit ceux en tête pour garder la course groupée. |
| FCP (First Contentful Paint) | Moment où le navigateur affiche le premier contenu de la page. |
| Fusion par secteur | Regrouper le décor fixe d'une portion de piste en quelques gros maillages pour réduire le nombre d'objets. |
| Gestion des couleurs | Conversion automatique des couleurs entre l'espace d'affichage (sRGB) et l'espace de calcul linéaire ; activée par défaut depuis Three.js r152. |
| HUD | Affichage en surimpression pendant la course (position, objet, vitesse). |
| Imposteur (billboard) | Image plate toujours tournée vers la caméra, qui remplace un objet 3D lointain. |
| IndexedDB | Base de données locale du navigateur, utilisable pour garder des géométries ou des images déjà générées. |
| Instanciation (`InstancedMesh`) | Dessiner de nombreuses copies d'une même géométrie en un seul appel. |
| Instantané (snapshot) | État de la course envoyé par le serveur à chaque client, 30 fois par seconde. |
| Interpolation d'instantanés | Dessiner les autres karts légèrement dans le passé, entre deux états reçus, pour un mouvement fluide. |
| « Légers » / « Détaillés » | Les deux niveaux graphiques du jeu. |
| Mini-turbo | Accélération obtenue en tenant un dérapage assez longtemps. |
| `modulepreload` | Indication dans la page qui fait télécharger un module JavaScript avant qu'il soit demandé. |
| Niveau de détail (LOD) | Version simplifiée d'un objet, affichée quand il est loin. |
| Occlusion ambiante précalculée | Assombrissement des creux et des pieds de murs enregistré une fois dans les couleurs des sommets, sans coût à l'exécution. |
| `onBeforeCompile` | Point d'accroche de Three.js pour modifier le code d'un shader standard ; fragile lors d'une montée de version. |
| p95, p99 | Valeur sous laquelle se trouvent 95 % ou 99 % des mesures ; décrit les mauvais moments mieux qu'une moyenne. |
| Particules sans état | Particules dont la position est recalculée à chaque image par le GPU à partir d'une graine et du temps, sans rien mémoriser ni mettre à jour en JavaScript. |
| Pas fixe | Faire avancer la simulation par tranches de durée constante (1/60 s), quel que soit le rythme d'affichage. |
| Prédiction et réconciliation | Le client applique tout de suite les commandes du joueur, puis corrige en douceur quand l'état du serveur arrive. |
| Programme de shader | Code compilé que le GPU exécute pour un matériau ; sa compilation peut geler l'affichage en r128. |
| Régulateur de qualité | Mécanisme qui baisse automatiquement la résolution ou les effets quand le temps d'image dépasse la cible. |
| Service worker | Script du navigateur qui garde les fichiers du jeu en cache et peut servir la page sans réseau. |
| Serveur autoritaire | Le serveur simule la course et son état fait foi ; les clients ne peuvent pas tricher sur leur position. |
| Shader | Petit programme exécuté par le GPU pour placer les sommets (shader de sommets) ou colorer les pixels (shader de fragments). |
| SwiftShader | GPU logiciel utilisé pour les mesures : il dessine juste mais lentement, d'où l'absence de chiffres d'images par seconde. |
| Texel | Pixel d'une texture. |
| Ticket de course | Jeton émis par le serveur au départ d'une course solo, exigé pour verser la récompense. |
| TSL | Langage de shaders de Three.js, nécessaire pour le moteur de rendu WebGPU. |
| Tunnel Cloudflare | Connexion sortante de la machine vers Cloudflare qui expose le serveur sans ouvrir de port ; transporte WebSocket, pas l'UDP. |
| WebGL 2 / WebGPU | Les deux interfaces graphiques des navigateurs ; WebGPU est la plus récente et n'est pas encore disponible partout. |
| WebSocket / WebTransport | Deux façons de garder une connexion ouverte entre navigateur et serveur ; WebSocket est fiable et ordonné, WebTransport permet des messages non ordonnés mais n'est pas mûr côté Node. |
| Worker | Fil d'exécution séparé : dans le navigateur pour construire un circuit sans geler la page, sur le serveur pour simuler une course. |

### 7.2 Références

Seuls les liens présents dans les rapports sont repris ; aucun n'a été vérifié de nouveau pour ce plan.

**Moteur et rendu** [R11, R12]

- Versions de Three.js : https://github.com/mrdoob/three.js/releases
- Guide de migration de Three.js : https://github.com/mrdoob/three.js/wiki/Migration-Guide
- Ticket n° 30560 (coût CPU de `WebGPURenderer` avec de nombreux objets) : https://github.com/mrdoob/three.js/issues/30560
- Mesure sur 4 000 maillages en r183 : https://discourse.threejs.org/t/webgpurenderer-2x-slower-cpu-and-5-10x-slower-first-frame-than-webglrenderer-on-many-mesh-scenes-r183-same-on-both-backends/91904
- Ce qui a changé dans Three.js en 2026 : https://www.utsubo.com/blog/threejs-2026-what-changed
- Cent conseils de bonnes pratiques Three.js : https://www.utsubo.com/blog/threejs-best-practices-100-tips
- Guide de migration WebGPU : https://www.utsubo.com/blog/webgpu-threejs-migration-guide
- Couverture de WebGPU : https://caniuse.com/webgpu
- Journal de développement de DRIFTIT (jeu de dérapage procédural, éclairage de nuit précalculé, échelle de qualité) : https://driftit.app/blog/building-a-drift-game-in-threejs
- Portfolio 2025 de Bruno Simon (jeu de conduite, sources ouvertes) : https://github.com/brunosimon/folio-2025
- meshoptimizer : https://github.com/zeux/meshoptimizer
- `InstancedMesh2` : https://github.com/agargaro/instanced-mesh

**Chargement** [R13]

- Guide de Poki sur les moteurs de jeu web : https://developers.poki.com/guide/web-game-engines
- CrazyGames, « arriver à la première image » : https://docs.crazygames.com/resources/getting-to-the-first-frame/
- `modulepreload` : https://web.dev/articles/modulepreload
- Budgets de performance dans la chaîne de build : https://web.dev/articles/incorporate-performance-budgets-into-your-build-tools
- `size-limit` : https://github.com/ai/size-limit
- Service worker avec Vite : https://vite-pwa-org.netlify.app/workbox/

**Hébergement** [R13, R14]

- Offre gratuite de Render : https://render.com/docs/free
- Tarifs de Render : https://render.com/pricing
- Sites statiques de Render : https://render.com/docs/static-sites
- Discussion de la communauté Render sur la mise en veille : https://community.render.com/t/do-web-services-on-a-free-tier-go-to-sleep-after-some-time-inactive/3303
- Fichiers statiques des Workers Cloudflare, facturation et limites : https://developers.cloudflare.com/workers/static-assets/billing-and-limitations/
- Tunnel Cloudflare : https://developers.cloudflare.com/cloudflare-one/networks/connectors/cloudflare-tunnel/
- WebSockets chez Cloudflare : https://developers.cloudflare.com/network/websockets/
- Tarifs de Neon : https://neon.com/pricing
- VPS OVHcloud : https://www.ovhcloud.com/en-ie/vps/ et https://blog.ovhcloud.com/vps-2027/
- Tarifs de Fly.io : https://fly.io/docs/about/pricing/
- Tarifs de Koyeb : https://www.koyeb.com/pricing
- Hetzner : https://www.hetzner.com/cloud/cost-optimized/
- Ressources gratuites d'Oracle : https://docs.oracle.com/en-us/iaas/Content/FreeTier/resourceref.htm

**Netcode** [R14]

- Gabriel Gambetta, architecture client-serveur des jeux : https://www.gabrielgambetta.com/client-server-game-architecture.html
- Valve, réseau multijoueur du moteur Source : https://developer.valvesoftware.com/wiki/Source_Multiplayer_Networking
- Gaffer on Games, interpolation d'instantanés : https://gafferongames.com/post/snapshot_interpolation/
- Gaffer on Games, compression d'instantanés : https://gafferongames.com/post/snapshot_compression/
- Couverture de WebTransport : https://caniuse.com/webtransport

**Rapports sources** (dans le dossier de travail de la revue, hors dépôt) : 01 sécurité ; 02 architecture serveur ; 03 rendu ; 04 chargement ; 05 gameplay ; 06 front-end ; 07 test en jeu solo ; 08 test en jeu mobile ; 09 test en jeu administrateur et multijoueur ; 10 mesures d'exécution ; 11 moteurs ; 12 techniques de rendu ; 13 techniques de chargement ; 14 hébergement et netcode ; 15 direction artistique des circuits.

---

## 8. Annexes

### 8.1 Backlog complet priorisé

Priorité : P0 = le jeu tombe, triche possible ou course cassée ; P1 = ressenti à chaque session ou débloque une décision ; P2 = amélioration nette, sans urgence ; P3 = plus tard ou optionnel. La priorité est un classement de ce plan, établi à partir des gravités données par les rapports. Effort, statut et source reprennent le § 4.

| ID | Élément | Domaine | Priorité | Effort | Statut | Source |
|---|---|---|---|---|---|---|
| SEC-1 | Gestionnaire d'erreur WebSocket et limite de trame | Sécurité | P0 | S | Fait | [R01] critique 1, [R09] BUG-01 |
| SEC-2 | URL invalide → 400, `catch` global, journal des rejets | Sécurité | P0 | S | Fait | [R01] critique 2 |
| SEC-3 | `ws` 8.23.4 | Sécurité | P0 | S | Fait | [R01] élevé 7 |
| SEC-4 | Quitter la salle au changement d'identité | Sécurité | P0 | S | Fait | [R01] élevé 4 |
| SEC-5 | `POLITIKART_MAX_RACES=2` sur Render | Sécurité | P0 | S | Fait | [R01], [R02] R-1 |
| SEC-6 | Ne payer que les pilotes présents | Sécurité | P0 | S | Fait | [R01] moyen 9 |
| SEC-7 | Délais du pool Postgres | Sécurité | P0 | S | Fait | [R02] S-1 |
| SEC-8 | Borner l'écho de ping et le tampon d'envoi | Sécurité | P0 | S | À faire | [R01] élevé 3, [R02] R-7 |
| SEC-9 | Tickets de course solo et plafond d'expérience | Sécurité | P0 | M | Fait pour le plafond d'expérience solo (3 000 par jour) ; À faire pour les tickets de course et `lastRaceAt` | [R01] élevé 5, [R05] B6, [R09] BUG-12 |
| SEC-10 | `TRUST_PROXY` numérique, sémaphore `scrypt`, verrou administrateur | Sécurité | P0 | S | À faire | [R01] élevé 6 |
| JEU-1 | IA coincée dans les chicanes, récupération | Gameplay | P0 | M | Fait | [R05] B1, amélioration 1 |
| JEU-2 | Solo au pas fixe de 60 Hz | Gameplay | P0 | M | Fait | [R05] B2, amélioration 2 |
| JEU-3 | Constantes `1/60` en dur | Gameplay | P0 | S | Fait | [R05] B3 |
| JEU-4 | Murs indulgents et bas-côté | Gameplay | P0 | S–M | Fait pour les murs ; À faire pour le bas-côté (le bord de route est meublé) | [R05] B4, amélioration 3 ; [R07] B-4 |
| JEU-5 | Marche arrière en descente | Gameplay | P0 | S | Fait | [R07] B-1 |
| SAL-1 | Tolérance de 4 pings manqués | Salles multijoueur | P0 | S | Fait | [R09] BUG-02 |
| RND-3 | Fuite de ressources GPU entre courses | Rendu | P0 | S | Fait | [R03] F4, [R10] |
| SEC-11 | Limites des workers, fin des courses inactives, plafond par compte | Sécurité | P1 | S | Fait pour l'inactivité en ligne (l'IA prend le volant après 10 s) ; À faire pour le reste | [R01] élevé 4, [R02] R-2 |
| SEC-12 | Écriture atomique des statistiques et des pièces | Sécurité | P1 | M | À faire | [R01] moyen 8, [R02] S-7 et S-8 |
| SEC-13 | Politibox dans une transaction | Sécurité | P1 | S | À faire | [R01] moyen 12 |
| SEC-14 | Plafond de sockets par adresse | Sécurité | P1 | S | À faire | [R01] moyen 10, [R09] BUG-13 |
| SEC-18 | Contrôle d'`Origin` à l'ouverture du WebSocket | Sécurité | P1 | S | À faire | [R14] |
| JEU-6 | Délai d'inactivité en ligne | Gameplay | P1 | S | Fait (l'IA prend le volant après 10 s sans commande ; un pilote absent à l'arrivée n'est pas payé) | [R05], [R09] BUG-05 |
| SAL-2 | Salle de six nouveaux comptes | Salles multijoueur | P1 | S | Fait | [R09] BUG-03 |
| SAL-3 | Bouton « Quitter » en course d'équipe | Salles multijoueur | P1 | S | Fait (D12) | [R09] BUG-04 |
| SAL-4 | Compte à rebours après la première arrivée | Salles multijoueur | P1 | S–M | Fait (D12) | [R09] BUG-05 |
| UI-1 | Clic des cabines d'essayage | Interface | P1 | S | Fait | [R08] B1 |
| UI-2 | Panneau de pause en paysage | Interface | P1 | S | Fait | [R08] B2 |
| UI-3 | Écran des circuits : Entrée et bouton visible | Interface | P1 | S | À faire | [R07] B-2 |
| CHG-1 | Polices hors de la feuille de style et réduites | Chargement | P1 | S | Fait | [R04] actions 2 et 4 |
| CHG-2 | Écran d'attente débloqué | Chargement | P1 | S | Fait | [R04] action 3 |
| CHG-3 | `modulepreload` et casting en parallèle | Chargement | P1 | S | Fait | [R04] action 5 |
| CHG-5 | Message de réveil du serveur | Chargement | P1 | S | Fait | [R04] action 8, [R02] |
| CHG-7 | Service worker avec interrupteur d'arrêt | Chargement | P1 | M | Fait, activé par défaut (`POLITIKART_SW=off` au build pour le couper) ; à confirmer par D5 | [R04] action 6, [R13] |
| CHG-8 | Coquille d'abord | Chargement | P1 | M–L | À faire | [R04] action 9, [R06] |
| CHG-12 | Moins de programmes de shaders, compilation non bloquante | Chargement | P1 | M | À faire | [R04] actions 16–17, [R12] § 6.2 |
| CHG-13 | Mesure en production et budget de taille | Chargement | P1 | S | À faire | [R13] |
| RND-1 | Rubans de route découpés | Rendu | P1 | S | Fait | [R03] F1, [R15] § 5.2 |
| RND-2 | Passe d'ombres allégée | Rendu | P1 | S–M | Fait (calage sur la grille de texels, boîte visée devant la caméra, petites pièces de kart sans ombre) ; écarté : une image sur deux (l'ombre du kart traînerait) | [R03] F2, [R12] § 3.3, [R15] |
| RND-5 | Fusion des groupes statiques | Rendu | P1 | M | Fait | [R03] F3 et F6 |
| RND-7 | Régulateur de qualité | Rendu | P1 | M | À faire | [R03] F5, [R12] § 6.1 |
| RND-8 | Fusion par secteur et visibilité précalculée | Rendu | P1 | M | À faire | [R12] § 2.4 et 2.9, [R10] |
| JEU-10 | Rééquilibrage des statistiques | Gameplay | P1 | M | À faire (D6) ; l'outil (curseurs de l'Atelier) est Fait | [R05] amélioration 6 |
| JEU-11 | Dérapage adouci | Gameplay | P1 | S | Fait (D7) | [R07] idée 1 |
| JEU-12 | Mini-turbo chargé à l'angle, troisième palier | Gameplay | P1 | S | À faire (D7) | [R05] B5, amélioration 4 |
| JEU-13 | Redessin des virages | Gameplay | P1 | L | À faire (D7, D14) | [R05] amélioration 4, [R07] |
| JEU-14 | Écart entre les coups, durées et parades | Gameplay | P1 | M | Fait (D8) | [R05] amélioration 7 |
| JEU-15 | Plafonds de malus (15 s sans pouvoir d'IA, immunité de 6 s) | Gameplay | P1 | S | Fait (D8) | [R07] idée 3 |
| ECO-1 | Politibox : plancher ou garantie, traînées en boutique | Économie | P1 | S–M | Fait (D11) | [R05], [R08] |
| ECO-2 | Pièces de niveau plafonnées | Économie | P1 | S | Fait (D11) | [R05] B6 |
| ECO-4 | Parcours invité | Économie | P1 | M | Fait en partie (D10) : reste les statistiques d'un candidat verrouillé | [R07], [R08] |
| MOB-1 | Action principale collante | Mobile | P1 | S | À faire | [R08] |
| MOB-2 | Commandes tactiles redessinées | Mobile | P1 | M | À faire | [R08] B10 |
| MOB-3 | Chevauchements HUD / commandes | Mobile | P1 | S–M | À faire | [R08] B3 |
| MOB-4 | Formulaire d'inscription | Mobile | P1 | S | À faire | [R08] B4, B5 |
| UI-8 | Garde-fou d'erreur, retrait de `window.__kr.endRace` | Interface | P1 | S | À faire | [R06] |
| ADM-1 | Refonte du tableau de bord | Administration | P1 | L | Fait | [R09] § 4 |
| ADM-2 | Confirmations avant bannissement et fermeture | Administration | P1 | S | Fait | [R09] |
| ADM-3 | Atelier : personnalisation et réglages globaux | Administration | P1 | L | Fait | [R09] § 5, fonctions 9, 11, 12, 17 |
| ADM-4 | Défauts d'ergonomie de l'administration | Administration | P1 | S–M | À faire (à vérifier après ADM-1 et ADM-3) | [R09] BUG-07, 08, 09, 11 |
| SRV-1 | Minuteur du worker | Serveur | P1 | S | À faire | [R02] R-4, [R10] |
| SRV-3 | Limites mémoire des workers | Serveur | P1 | S | À faire | [R02] R-2 |
| SRV-5 | Arrêt propre et gestionnaire `exit` | Serveur | P1 | M | À faire | [R02] R-6, S-2 |
| SRV-9 | Observabilité | Serveur | P1 | M | À faire | [R02] S-9 à S-11 |
| NET-0 | Mesures réseau de référence | Netcode | P1 | S | À faire | [R14] étape 0 |
| NET-1 | Instantanés binaires en delta | Netcode | P1 | M–L | À faire | [R02] R-5, [R14] étape 1, [R05] |
| HEB-1 | Client statique sur Cloudflare | Hébergement | P1 | M | À faire (D2) | [R13], [R14] |
| PAR-1 | Système de particules sans état | Particules | P1 | M | Fait | [R12] § 1.1, [R15] § 4.1, [R03] F8 |
| ART-1 | Corrections visuelles globales | Cartes et art | P1 | M | À faire | [R15] § 2 et § 7 |
| ART-2 | Décors non étirés, monuments à l'échelle | Cartes et art | P1 | M | À faire | [R15] § 2.2–2.3 |
| ART-3 | Shader d'eau et rivage de Marseille | Cartes et art | P1 | M–L | À faire | [R15] § 3.2, 3.5 |
| TST-2 | Suites relancées sur machine calme | Tests | P1 | S | À faire | [R06] |
| TST-3 | Captures de référence, test de non-fuite, simulations en CI | Tests | P1 | M | À faire | [R11], [R03], [R05] |
| MOT-0 | Captures de référence et mesures sur deux téléphones | Moteur | P1 | M | À faire (D1) | [R11] étape 0 |
| MOT-1 | Three.js r128 → r151 | Moteur | P1 | M | À faire (D1) | [R11] étape 1 |
| MOT-2 | Three.js r151 → r188, apparence de compatibilité | Moteur | P1 | L | À faire (D1) | [R11] étape 2, [R03] |
| SEC-15 | Cache de `/api/roster` | Sécurité | P2 | S–M | À faire | [R01] moyen 11 |
| SEC-16 | Lot de points de sécurité faibles | Sécurité | P2 | M au total | À faire | [R01] faibles 13–20, [R02] ST |
| SEC-17 | Image Docker alignée et figée | Sécurité | P2 | S | À faire | [R01] |
| JEU-7 | Pause quand l'onglet est masqué | Gameplay | P2 | S | À faire | [R05] B7 |
| JEU-8 | Objectifs inatteignables et défauts mineurs de course | Gameplay | P2 | S–M | À faire | [R05] B8–B15 |
| JEU-9 | Générateur aléatoire propre à la course | Gameplay | P2 | S | À faire | [R05] B13 |
| SAL-5 | Reconnexion et reprise de course | Salles multijoueur | P2 | L | Fait (D12) | [R09] BUG-06, [R14] étape 5 |
| SAL-6 | Envoi en direct des changements de l'Atelier | Salles multijoueur | P2 | S–M | À faire (D12) | [R09] BUG-10 |
| UI-4 | Finitions des résultats, de la caméra et des compteurs | Interface | P2 | S–M | À faire | [R07] B-3, B-5 à B-11 ; [R08] B7–B11 |
| CHG-4 | Panneau d'administration hors du bundle joueur | Chargement | P2 | S | Fait | [R04] action 7 |
| CHG-6 | Moteur découpé par circuit | Chargement | P2 | M | Fait | [R04] action 10 |
| CHG-9 | Construction du circuit dans un Worker | Chargement | P2 | M–L | À faire | [R04] action 12, [R13] |
| CHG-10 | Cache de la géométrie construite | Chargement | P2 | M, après CHG-9 | À faire | [R04] action 13 |
| CHG-11 | Cache d'images, pré-construction, « Course rapide » | Chargement | P2 | M | À faire | [R04] actions 11 et 14, [R13] |
| RND-4 | Pièces et urnes proches seulement | Rendu | P2 | S | Fait | [R03] F10 |
| RND-6 | Libération de la texture d'ombre du menu | Rendu | P2 | S | Fait | [R03] F12, [R10] |
| RND-9 | Transformations statiques figées | Rendu | P2 | S | À faire | [R10], [R12] § 6.6 |
| RND-10 | Traînées instanciées | Rendu | P2 | M | À faire | [R03] F7 |
| RND-11 | Balancement des arbres dans le shader | Rendu | P2 | S–M | À faire | [R03] F9 |
| RND-12 | Niveaux de détail et cylindres simplifiés | Rendu | P2 | S–M | À faire | [R03] F14, [R15] § 5.2 |
| RND-13 | Moins de matériaux | Rendu | P2 | M | À faire | [R03] F11, [R15] § 5.2 |
| RND-15 | Atlas d'enseignes et teintes par sommets | Rendu | P2 | M | À faire | [R15] § 5.2, [R12] § 5 |
| RND-16 | Suppression de la géométrie jamais vue | Rendu | P2 | S–M | À faire | [R15] § 5.2 |
| RND-17 | Hygiène d'allocation par image | Rendu | P2 | S–M | À faire | [R10], [R12] § 6.4 |
| RND-18 | Effets CPU passés sur GPU | Rendu | P2 | M | À faire (les effets liés aux karts restent sur CPU ; seuls l'ambiance, la pluie et la célébration sont sur GPU) | [R03] F8 |
| JEU-16 | Aspiration | Gameplay | P2 | S | Fait (D9) | [R05] amélioration 5 |
| JEU-17 | Départ canon | Gameplay | P2 | S | Fait (D9) | [R05] amélioration 8 |
| JEU-18 | Niveaux de difficulté, élastique en mètres | Gameplay | P2 | M | Fait (D9) | [R05] amélioration 9 |
| JEU-19 | Rangées d'objets sans trou central | Gameplay | P2 | S | À faire | [R07] |
| JEU-21 | Sensation de vitesse (caméra, lignes de vitesse) | Gameplay | P2 | S | À faire | [R12] § 7.3, [R07] idée « juice » |
| ECO-3 | Première boîte, confirmation d'achat, boucle quotidienne | Économie | P2 | S | Fait en partie (D11) : première boîte offerte ; reste la confirmation d'achat | [R08] |
| MOB-5 | Bouton Retour du navigateur | Mobile | P2 | S–M | À faire | [R08] B6 |
| MOB-6 | Cibles de 44 px, texte de 12 px, boutique et garage | Mobile | P2 | M | À faire | [R08] |
| UI-5 | `doctype`, `lang="fr"`, zoom autorisé | Interface | P2 | S | À faire | [R06] |
| UI-6 | Manette, focus clavier, contraste d'erreur | Interface | P2 | M | À faire | [R06] |
| UI-7 | Budget de peinture de l'interface | Interface | P2 | S–M | À faire | [R06] |
| ADM-5 | Journal d'audit et registre des pièces | Administration | P2 | M | À faire | [R09] fonction 5, [R02] |
| ADM-6 | Courses touchées par l'administrateur | Administration | P2 | S | À faire | [R09] BUG-14 |
| SRV-2 | Drapeau « sans affichage » du moteur | Serveur | P2 | S–M | À faire | [R02] R-3 |
| SRV-7 | Découpage de `server.js` | Serveur | P2 | M | À faire | [R02] S-3, S-4 |
| SRV-8 | Migrations versionnées, récompenses en transaction | Serveur | P2 | M | À faire | [R02] S-6, S-7 |
| SRV-10 | Requêtes, index et sessions | Serveur | P2 | M | À faire | [R02] D-1 à D-5 |
| SRV-11 | Historique des courses | Serveur | P2 | M–L | À faire (ADM-1 en couvre la base) | [R02] |
| SRV-12 | Réglages des fichiers statiques | Serveur | P2 | S | À faire | [R02] ST-2, ST-4, ST-5 |
| NET-2 | Redondance et tampon d'entrées | Netcode | P2 | M | À faire | [R14] étape 2 |
| NET-3 | Lissage des karts distants | Netcode | P2 | M | À faire | [R14] étape 3, [R05] |
| HEB-2 | Pings aux heures de jeu | Hébergement | P2 | S | À faire (D4) | [R02], [R13], [R14] |
| HEB-3 | Migration du serveur | Hébergement | P2 | L | À faire (D3, D15) | [R02], [R14] |
| PAR-2 | Ambiance par circuit | Particules | P2 | M | Fait | [R15] § 4.2 et § 7 |
| PAR-3 | Célébration d'arrivée | Particules | P2 | S–M | Fait | [R15] § 4.3 |
| ART-4 | Vue d'axe et traversée par circuit | Cartes et art | P2 | L | À faire (D14) | [R15] § 2.2, § 3 |
| ART-5 | Murs de rue | Cartes et art | P2 | L | À faire | [R15] § 3 |
| ART-6 | Sol à plusieurs matières, brouillard de hauteur, horizon | Cartes et art | P2 | M | À faire | [R15] § 2.4, 2.6 |
| ART-7 | Aspect de nuit | Cartes et art | P2 | L | À faire (D14) | [R15] § 2.5, [R12] § 4 et 7.7 |
| ART-8 | Occlusion ambiante dans les sommets | Cartes et art | P2 | M | À faire | [R15] § 2.5, [R12] § 3.1 |
| FE-1 | `useUiSelector` | Front-end | P2 | M | À faire | [R06] |
| FE-2 | Écrans d'administration montés à la demande | Front-end | P2 | S | À faire | [R06] |
| FE-3 | Découpage de `store.ts` et de `game.js` | Front-end | P2 | L | À faire | [R06] |
| TST-1 | Horloge de test de bout en bout | Tests | P2 | M | À faire | [R06] |
| MOT-3 | Couleurs et lumières correctes | Moteur | P2 | L | À faire (D1) | [R11] étape 3 |
| MOT-4 | Performance WebGL après montée (`compileAsync`, regroupement, ombres en cascade) | Moteur | P2 | L | À faire (D1) | [R11] étape 4 |
| RND-14 | Attributs quantifiés | Rendu | P3 | M | À faire | [R03] F13 |
| JEU-20 | Contre-la-montre, fantômes, Grand Prix, tutoriel | Gameplay | P3 | L | À faire | [R05] amélioration 10, [R07] |
| ADM-7 | Suite des fonctions d'administration | Administration | P3 | L au total | À faire | [R09] § 7 |
| SRV-4 | Workers préchauffés | Serveur | P3 | M | À faire | [R02] R-2 |
| SRV-6 | Moteur instanciable | Serveur | P3 | L | À faire | [R02] R-2 |
| NET-4 | Prédiction des objets et des contacts | Netcode | P3 | L | À faire | [R14] étape 4 |
| NET-5 | Enregistrement des courses | Netcode | P3 | M | À faire | [R14] étape 5 |
| HEB-4 | Passerelle et hôtes de course séparés | Hébergement | P3 | L | À faire | [R02] |
| PAR-4 | Reste des systèmes globaux | Particules | P3 | M | À faire | [R15] § 4.3, [R12] § 7.4–7.5 |
| ART-9 | « Légers » reconstruit | Cartes et art | P3 | L | À faire | [R15] § 5.3 |
| FE-4 | Contrats typés partagés | Front-end | P3 | M | À faire | [R06] |
| MOT-5 | Palier WebGPU optionnel | Moteur | P3 | L | À faire (D1) | [R11] étape 5, [R12] |

### 8.2 Contradictions entre rapports et arbitrages

| N° | Sujet | Ce que disent les rapports | Arbitrage retenu et raison |
|---|---|---|---|
| 1 | Coût CPU d'une course sur le serveur | [R14] reprend un commentaire du code (2,8 ms par seconde de course, « une trentaine de courses en théorie » sur 0,1 CPU, plus de 100 par cœur) et précise n'avoir rien mesuré. [R02] et [R10] mesurent 36 à 65 ms par seconde de course ; [R05] note que le commentaire est périmé (0,96 ms par pas, 5,7 % d'un cœur). | Les mesures : une course jouable sur Render gratuit, environ 10 à 12 par cœur. Le commentaire du code est à corriger. |
| 2 | Débit par joueur | 45 kB/s (commentaire du code, [R14]) ; 44 à 53 kB/s mesurés avec un humain et cinq IA [R02] ; environ 65 kB/s calculés à partir d'instantanés de 2 031 octets [R05]. | Fourchette de 44 à 65 kB/s. Le chiffre de 31 heures-joueur pour 5 Go est celui du rapport 14 à 45 kB/s ; il est plus bas si le débit réel est de 65 kB/s. À mesurer en production (NET-0). |
| 3 | Élastique de rattrapage de l'IA | [R07] le juge « très fort » d'après une course et les bornes du code (0,84 à 1,14). [R05] le mesure sur 228 courses : multiplicateurs moyens de 0,99 à 1,01, aucun effet quand on le coupe. | [R05], qui mesure. Le resserrement ressenti par [R07] vient d'autres mécanismes (bonus de rattrapage du joueur, objets, écarts de statistiques). L'élastique est à refaire en mètres (JEU-18), pas à adoucir. |
| 4 | Poids de Three.js après montée | +17 kB compressés pour les 68 symboles du jeu [R04] ; +8 kB pour une application minimale [R11]. | Les deux sont mesurés sur des bundles différents ; on retient +8 à +17 kB, le chiffre de [R04] étant le plus proche du jeu réel. Dans les deux cas, la montée ne réduit pas le téléchargement. |
| 5 | Temps de construction d'un circuit | 4,1 s de JavaScript pour l'Élysée [R04] ; 198 à 952 ms selon circuit et niveau [R10]. | [R10], mesuré en priorité temps réel ; [R04] indique lui-même qu'il faut attendre environ la moitié sur une machine au repos. Le chiffre de [R04] reste une borne haute. |
| 6 | Offre gratuite de Koyeb | [R13] la cite comme solution (réveil en 1 à 5 s). [R14], après lecture de la page de tarifs, indique qu'il n'y a plus d'offre gratuite pour les nouveaux comptes (29 $ + calcul). | [R14], plus précis sur ce point. Koyeb sort des options gratuites. |
| 7 | Offre gratuite de Fly.io | [R13] : pas d'offre gratuite pour les nouvelles organisations. [R14] : une allocation de 5 $ est affichée, à confirmer dans le tableau de bord. | Non tranché : à considérer comme payant (environ 4 $ par mois) jusqu'à vérification. |
| 8 | Pings de maintien en éveil | [R02] et [R04] les proposent comme correctif le moins cher ; [R13] rapporte que l'équipe de Render y voit un abus ; [R14] déconseille le ping permanent et accepte un ping limité au soir. | Décision du propriétaire (D4). Recommandation : d'abord le client sur CDN, puis un ping limité aux heures de jeu si l'attente du multijoueur gêne. |
| 9 | Base de données en auto-hébergement | [R02] : Postgres local en production, Neon pour les essais de restauration. [R14] : garder Neon pour les comptes, Postgres local pour l'analytique. | [R14] pour commencer (la base survit à une panne de la machine unique), [R02] ensuite, une fois une restauration testée (D15). |
| 10 | Shaders à porter pour WebGPU | [R11] : deux `ShaderMaterial` et un point d'accroche `onBeforeCompile`. [R03] : quatre fichiers qui modifient des shaders (`stagelook.js`, `kartstage.js`, `hemicycle.js`, `pilot.js`). | [R03], qui a lu les fichiers en détail. Le portage WebGPU est donc un peu plus large qu'annoncé par [R11], ce qui conforte son statut d'étape optionnelle. |
| 11 | Façon dont Three.js est chargé | [R12] suppose un script global `three.min.js`. [R04], [R11] et [R13] mesurent un morceau ESM produit par Vite. | [R04] et [R11]. Le conseil de [R12] de « passer en ESM » est sans objet. |
| 12 | Stratégie d'ombres | [R12] : texture d'ombre statique calculée une fois, ombres « pastille » sous les karts, pas de texture d'ombre sur téléphone. [R03] : cadence une image sur deux, liste réduite, boîte serrée. [R15] : liste réduite, pastilles pour les petits objets, 1024². | Compatibles. Ordre retenu : cadence réduite (en cours), puis liste réduite et pastilles ; « légers » n'a déjà pas d'ombres. |
| 13 | Nombre d'appels de dessin | 800 à 1 150 sur la grille de départ [R03] ; médianes de 693 à 851 le long du tour [R10] ; moyennes de 356 à 410 dans une visionneuse [R15]. | Méthodes différentes. La référence du plan est [R10] (tout le tour, en course) ; les autres chiffres ne servent qu'à l'intérieur de leur rapport. |
| 14 | Aspect de course de référence | [R12] part de la palette nocturne de l'hémicycle. [R15] constate que les courses se déroulent surtout de jour. | [R15], qui a regardé les images ; d'où la décision D14 sur un climat signature par circuit. |
| 15 | `BatchedMesh` | [R03] y voit le remède naturel au morcellement après la montée. [R11] et [R12] sont prudents (retours contrastés, Firefox sans `WEBGL_multi_draw`, la fusion statique coûte moins cher). | Fusion par secteur d'abord (RND-8, possible en r128) ; `BatchedMesh` seulement là où il faut éliminer objet par objet, et après mesure. |
| 16 | Un tour ou trois tours | [R07] propose trois tours sur une boucle plus courte ; [R05] raisonne à l'intérieur d'un long tour unique. | Non tranché : rattaché à la décision D7, car il dépend du redessin des virages. |
| 17 | Délai de grâce à l'arrêt du serveur | 15 minutes [R02] ; 6 minutes [R14]. | 15 minutes tant que le compte à rebours de fin de course (SAL-4) n'existe pas, 6 minutes ensuite. |
| 18 | Ordre entre optimisations et montée de version | [R11] présente la montée comme le chantier principal ; [R03], [R04] et [R12] demandent d'abord les optimisations possibles en r128. | Optimisations r128 d'abord (phase 3, en partie en cours), montée ensuite (phase 7). [R11] ne dit pas le contraire : son étape 4 reprend ces optimisations. |

### 8.3 Ce que personne n'a mesuré

À garder en tête avant de s'engager sur un gain :

- Images par seconde, temps GPU, coût de remplissage et temps réel de compilation des shaders sur un vrai téléphone [R03, R04, R10].
- Safari et WebKit réels (les tests mobiles ont tourné dans Chromium) ; clavier virtuel et encoche réels [R08].
- Une course mobile menée jusqu'à l'arrivée [R08].
- Le comportement réel du CPU de Render (émulation seulement) et le maintien en éveil par une connexion WebSocket ouverte [R02].
- Les chemins Postgres du serveur (lus, pas exécutés) [R02].
- La latence, la gigue et les pertes de vrais joueurs (le chiffre de 190 ms de retard est déduit du code) [R05, R14].
- Les caractéristiques de la machine personnelle [R02, R14].
- La distinction entre cache qui se remplit et fuite sans borne pour les canevas, textures et programmes (trois courses seulement) [R10].
- Tous les gains du guide de techniques de rendu, qui sont des inférences et non des profils de Politikart [R12].
