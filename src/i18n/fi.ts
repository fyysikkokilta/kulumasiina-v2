const fi = {
  metadata: {
    title: 'FK-Kulut',
    description: 'Fyysikkokillan kulukorvausjärjestelmä'
  },
  ExpenseForm: {
    title: 'FK-Kulut',
    submit: 'Lähetä',
    payee_name: 'Maksun saajan nimi',
    payee_name_placeholder: 'Kullervo Kularoija',
    payee_contact: 'Yhteystiedot',
    payee_contact_placeholder: 'Telegram / Sähköposti / Puhelinnumero',
    iban: 'IBAN',
    iban_placeholder: 'FI12 3456 7890 1234 56',
    remember_payee: 'Tallenna yllä olevat tiedot tähän selaimeen',
    claim_title: 'Kulukorvauksen otsikko',
    claim_title_placeholder: '(tapahtuma) kulut ja matkat',
    personal_id_code: 'Henkilötunnus',
    personal_id_code_placeholder: '123456-789A',
    add_expense: 'Kulu',
    add_mileage: 'Matka',
    max_items_reached: 'Maksimimäärä kuluja saavutettu',
    max_mileages_reached: 'Maksimimäärä matkoja saavutettu',
    entries_count: '{items}/{maxItems} kulua, {mileages}/{maxMileages} matkaa',
    total: 'Summa',
    edit: 'Muokkaa',
    remove: 'Poista',
    entries: 'Kirjaukset',
    expense_item: 'Kulu',
    mileage: 'Matka',
    attachments: '{attachments, plural, =1 {tosite} other {tositetta}}',
    route: 'Reitti',
    plate_number: 'Rekisterinumero',
    success: {
      title: 'Onnistui!',
      sub_title: 'Kulukorvaushakemus on lähetetty onnistuneesti.',
      send_another: 'Lähetä toinen'
    },
    failure: {
      title: 'Virhe!',
      sub_title: 'Kulukorvaushakemuksen lähettäminen epäonnistui. Yritä uudelleen.',
      try_again: 'Yritä uudelleen'
    },
    privacy_policy:
      'Lähettämällä tämän lomakkeen hyväksyt <privacy_policy>tietosuojaselosteen</privacy_policy>.',
    errors: {
      payee_name: 'Syötä maksun saajan nimi!',
      payee_contact: 'Syötä yhteystiedot!',
      iban_required: 'Syötä IBAN!',
      iban_invalid: 'Virheellinen IBAN-muoto!',
      claim_title: 'Syötä kulukorvauksen otsikko!',
      personal_id_code_required: 'Henkilötunnus tarvitaan matkakorvauksien maksamista varten!',
      personal_id_code_invalid: 'Virheellinen henkilötunnus!',
      no_entries: 'Lisää vähintään yksi kulu tai matka!'
    }
  },
  EntryCommonFields: {
    description: 'Kuvaus',
    description_placeholder: 'Kuvaus kulusta',
    date: 'Päivämäärä',
    select_date: 'Valitse päivämäärä',
    account: 'Kirjanpito-tili',
    select: 'Valitse...',
    account_placeholder: 'Voit jättää tämän tyhjäksi, jos et tiedä oikeaa tiliä.'
  },
  ItemForm: {
    add: 'Lisää kulu',
    edit: 'Muokkaa kulua',
    attachments: 'Tositteet',
    attachments_help: 'Kuvat ja PDF (max 20 kpl, 8 MB / tiedosto).',
    attachment_file: 'Tiedosto',
    preview_file: 'Esikatsele',
    attachment_value: 'Summa',
    remove_attachment: 'Poista tosite',
    upload: 'Lisää tosite',
    value_placeholder: '0.00',
    value_unit: '€',
    is_not_receipt: 'Lisäliite',
    upload_note: 'Yleisimmät kuvatiedostotyypit ja PDF-tiedostot ovat tuettuja.',
    close: 'Sulje',
    cancel: 'Peruuta',
    ok: 'OK',
    errors: {
      description: 'Anna kuvaus!',
      date: 'Anna päivämäärä!',
      account_invalid: 'Tilin on oltava 0–4 numeroa',
      value_min: 'Summan on oltava suurempi kuin 0.01',
      value_max: 'Summan on oltava pienempi kuin 1,000,000',
      attachments_min: 'Lisää vähintään yksi tosite!',
      attachments_max: 'Enintään 20 tositetta per kulu',
      at_least_one_value: 'Vähintään yhdellä tositteella tulee olla rahallinen arvo!',
      upload_failed: 'Tiedoston lataus epäonnistui. Yritä uudelleen.',
      file_too_large: 'Tiedoston on oltava enintään 8 MB.'
    }
  },
  MileageForm: {
    add: 'Lisää matka',
    edit: 'Muokkaa matkaa',
    route: 'Reitti',
    route_placeholder: 'kiltahuone -> kohde (osoite) -> kiltahuone',
    distance: 'Matkan pituus',
    distance_placeholder: '0',
    distance_unit: 'km',
    plate_number: 'Rekisterinumero',
    plate_number_placeholder: 'ABC-123',
    close: 'Sulje',
    cancel: 'Peruuta',
    ok: 'OK',
    errors: {
      description: 'Anna kuvaus!',
      date: 'Anna päivämäärä!',
      route: 'Anna käytetty reitti!',
      distance_required: 'Anna matkan pituus!',
      distance_invalid: 'Anna positiivinen matkan pituus!',
      plate_number: 'Anna autosi rekisterinumero!',
      plate_number_invalid: 'Virheellinen rekisterinumeron muoto',
      account_invalid: 'Tilin on oltava 0–4 numeroa'
    }
  },
  FormResult: {
    success: {
      status_link_note:
        'Tallenna linkki, niin voit seurata hakemuksesi käsittelyä. Kaikki, joilla on linkki, näkevät hakemuksen otsikon, summan ja tilan.',
      status_link: 'Seuraa hakemusta',
      status_link_expenses: 'Seuraa kuluhakemusta',
      status_link_mileages: 'Seuraa matkahakemusta',
      title: 'Onnistui!',
      sub_title: 'Kulukorvaushakemus on lähetetty onnistuneesti.',
      send_another: 'Lähetä toinen'
    },
    failure: {
      title: 'Virhe!',
      sub_title: 'Kulukorvaushakemuksen lähettäminen epäonnistui. Yritä uudelleen.',
      try_again: 'Yritä uudelleen'
    }
  },
  Login: {
    title: 'Kirjautuminen vaaditaan',
    description: 'Kirjaudu sisään käyttääksesi kulumasiinaa.',
    login_google: 'Kirjaudu Google-tilillä',
    cancel: 'Peruuta',
    login: 'Kirjaudu',
    logout: 'Kirjaudu ulos',
    loading: 'Ladataan...'
  },
  LanguageSwitcher: {
    other_language: 'EN'
  },
  AdminEntryTable: {
    search: 'Hae viitenumerolla tai summalla',
    table: {
      archived: 'Arkistoitu',
      id: 'ID',
      date: 'Päivämäärä',
      description: 'Kuvaus',
      name: 'Nimi',
      title: 'Otsikko',
      total: 'Summa',
      status: 'Tila',
      actions: 'Toiminnot',
      contact: 'Yhteystiedot',
      iban: 'IBAN',
      items: 'Kulut',
      mileages: 'Matkat',
      select_account: 'Valitse kirjanpito-tili',
      attachments: 'Tositteet',
      not_receipt: 'Lisäliite',
      route: 'Reitti',
      plate_number: 'Rekisterinumero',
      select: 'Valitse...',
      reference: 'Viivakoodin viitenumero',
      status_link: 'Seurantasivu',
      nocfo_voucher: 'Avaa tosite NoCFO:ssa',
      rejection_note: 'Hylkäyksen syy',
      incomes_register: 'Tulorekisteritiedosto ladattu',
      nocfo_error: 'Ei viety NoCFO:hon'
    },
    table_pagination: {
      previous: 'Edellinen',
      next: 'Seuraava',
      page: 'Sivu',
      of: '/',
      no_data_available: 'Ei tietoja saatavilla',
      select: 'Valitse...',
      per_page: '/ sivu'
    },
    status: {
      submitted: 'VASTAANOTETTU',
      approved: 'HYVÄKSYTTY',
      paid: 'MAKSETTU',
      denied: 'HYLÄTTY',
      archived: 'ARKISTOITU',
      active: 'AKTIIVINEN'
    },
    filter: {
      all_statuses: 'Kaikki tilat',
      all: 'Kaikki',
      active: 'Aktiiviset',
      archived: 'Arkistoidut',
      submitted: 'Vastaanotettu',
      approved: 'Hyväksytty',
      paid: 'Maksettu',
      denied: 'Hylätty',
      filter: 'Suodata',
      reset: 'Nollaa',
      ok: 'OK',
      name_placeholder: 'Suodata nimellä',
      title_placeholder: 'Suodata otsikolla',
      total_placeholder: 'Min. summa',
      date_placeholder: 'Päivämäärästä',
      start_date: 'Aloituspäivä',
      end_date: 'Lopetuspäivä',
      search_in_filters: 'Hae suodattimista',
      no_names_found: 'Nimeä ei löytynyt'
    },
    actions: {
      pdf: 'PDF',
      edit: 'Muokkaa',
      approve: 'Hyväksy',
      deny: 'Hylkää',
      pay: 'Merkitse maksetuiksi',
      reset: 'Nollaa',
      archive: 'Arkistoi',
      clear_mark: 'Poista merkintä',
      send_to_nocfo: 'Lähetä NoCFO:hon'
    },
    selection: {
      entries_selected: '{entries, plural, =1 {hakemus} other {hakemusta}} valittu',
      status: 'Tila',
      mixed_statuses: 'Sekalaiset tilat - jotkut toiminnot eivät ole käytettävissä'
    },
    bulk_actions: {
      approve_selected: 'Hyväksy valitut',
      deny_selected: 'Hylkää valitut',
      mark_as_paid: 'Merkitse maksetuiksi',
      reset_selected: 'Nollaa valitut',
      archive_selected: 'Arkistoi valitut',
      remove_old_archived: 'Poista vanhat arkistoidut hakemukset ({count})',
      copy_clipboard_text: 'Kopioi leikepöydälle',
      select_unreported: 'Valitse tulorekisteriin ilmoittamattomat ({count})',
      sync_nocfo: 'Hae muutokset NoCFO:sta',
      incomes_register: 'Tulorekisteritiedosto'
    }
  },
  AdminEntryExpandedRow: {
    select: 'Valitse...'
  },
  ApproveModal: {
    title: 'Hyväksy hakemus',
    date: 'Hyväksymispäivä',
    date_error: 'Valitse hyväksymispäivä',
    approval_note: 'Hyväksymismerkintä',
    approval_note_error: 'Anna hyväksymismerkintä',
    approval_note_placeholder: 'Raadin kokous xx/yy',
    submit: 'Hyväksy',
    cancel: 'Peruuta',
    close: 'Sulje'
  },
  DenyModal: {
    title: 'Hylkää hakemus',
    reason: 'Syy',
    reason_note: 'Hakija näkee tämän seurantasivulla.',
    reason_error: 'Kirjoita hylkäyksen syy',
    submit: 'Hylkää',
    cancel: 'Peruuta',
    close: 'Sulje'
  },
  ClaimStatus: {
    submitted: 'Vastaanotettu',
    approved: 'Hyväksytty',
    paid: 'Maksettu',
    denied: 'Hylätty',
    reason: 'Syy',
    copy_link: 'Kopioi linkki',
    not_found: 'Hakemusta ei löytynyt. Linkki voi olla virheellinen tai hakemus on jo poistettu.',
    explanation: {
      submitted: 'Hakemuksesi on vastaanotettu ja odottaa käsittelyä.',
      approved: 'Hakemuksesi on hyväksytty ja odottaa maksua.',
      paid: 'Korvaus on maksettu tilillesi.',
      denied: 'Hakemuksesi on hylätty. Voit lähettää uuden, korjatun hakemuksen.'
    }
  },
  PayModal: {
    title: 'Merkitse maksetuiksi',
    title_bank: 'Maksa pankissa',
    paid_from_nocfo:
      'Hakemus merkitään maksetuksi automaattisesti, kun maksu on kohdistettu NoCFO:ssa.',
    date: 'Maksupäivä',
    date_error: 'Valitse maksupäivä',
    submit: 'Merkitse maksetuiksi',
    cancel: 'Peruuta',
    close: 'Sulje'
  },
  Nocfo: {
    not_configured: 'NoCFO-integraatiota ei ole otettu käyttöön',
    paid_in_nocfo:
      'Hakemus {title} merkitään maksetuksi, kun sen maksu on kohdistettu tositteeseen NoCFO:ssa',
    status_changed: 'Hakemuksen {title} tila on muuttunut, joten toimintoa ei voi enää tehdä',
    locked_paid: 'Tosite on jo maksettu NoCFO:ssa. Poista ensin maksun kohdistus NoCFO:ssa.',
    nothing_to_pay: 'Hakemuksessa ei ole maksettavaa, joten NoCFO:hon ei ole kirjattavaa',
    missing_account:
      'Valitse ensin kirjanpitotili jokaiselle riville. NoCFO kirjaa jokaisen rivin tilille.',
    unknown_account: 'Tiliä {accounts} ei löydy NoCFO:sta',
    no_payables_account: 'NoCFO:ssa ei ole asetettu ostovelkojen tiliä',
    attachment: 'Liitetiedoston lukeminen epäonnistui',
    request_failed: 'Yhteys NoCFO:hon epäonnistui',
    unexpected: 'Odottamaton virhe'
  },
  PaymentCode: {
    payee: 'Saaja',
    iban: 'IBAN',
    amount: 'Summa',
    reference: 'Viitenumero',
    barcode: 'Pankkiviivakoodi',
    copy: 'Kopioi',
    reference_note:
      'Lue viivakoodi pankkisovelluksella tai liitä numerosarja pankkiin virtuaaliviivakoodina. Viivakoodiin ei voi liittää viestiä, joten maksussa käytetään tälle hakemukselle luotua viitenumeroa.',
    not_available:
      'Pankkiviivakoodin voi luoda vain suomalaiselle IBAN-tilinumerolle ja nollaa suuremmalle summalle. Maksa yllä olevilla tiedoilla.'
  },
  IncomesRegister: {
    not_configured: 'Tulorekisterivientiä ei ole otettu käyttöön',
    not_paid: 'Vain maksetun hakemuksen voi ilmoittaa: {title}',
    no_mileage: 'Hakemuksessa ei ole ilmoitettavia kilometrikorvauksia: {title}',
    already_reported:
      'Hakemuksesta {title} on jo ladattu tulorekisteritiedosto. Jos tarvitset uuden, avaa hakemus ja poista merkintä.',
    changed: 'Joku muu muutti hakemuksia samaan aikaan. Päivitä sivu ja yritä uudelleen.',
    missing_gov_id: 'Hakemuksesta puuttuu henkilötunnus: {title}'
  },
  DeleteOldArchivedModal: {
    title: 'Poista vanhat arkistoidut hakemukset',
    text_1: 'Haluatko varmasti poistaa vanhat arkistoidut hakemukset? Tätä toimintoa ei voi perua.',
    text_2:
      'NoCFO säilyttää oman tositteensa jokaisesta hakemuksesta; hakemusten poistaminen täältä ei poista sieltä mitään.',
    remove: 'Poista',
    cancel: 'Peruuta',
    close: 'Sulje'
  },
  PreviewModal: {
    close: 'Sulje',
    is_not_receipt: 'Lisäliite',
    loading: 'Ladataan…'
  }
} as const

export default fi
