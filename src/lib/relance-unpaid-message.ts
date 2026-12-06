// Message par défaut de la relance des inscrits sans paiement.
// WHY: module sans dépendance, importable par la page (code navigateur) comme par le serveur.

/** Longueur maximale du modèle de message (avant insertion du prénom et du lien). */
export const UNPAID_MAX_TEMPLATE = 900;

export const DEFAULT_UNPAID_MESSAGE =
  "Bonjour {prénom}, c'est l'équipe Mi Casa Gabon. Votre alerte logement est prête, mais votre accès n'est pas encore activé : vous ne recevez donc pas les annonces. Pour 1 000 FCFA la semaine (super promo d'ouverture), activez-le ici : {lien}\nUn souci pour payer ? Répondez à ce message, on vous aide.";
