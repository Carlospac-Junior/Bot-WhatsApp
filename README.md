# WhatsApp Bot - Envio Automatizado

Bot para envio automatizado de mensagens via WhatsApp com interface web.

## Características

- ✅ **Envio individual**: Envia 1 mensagem por vez no intervalo configurado
- ✅ **Interface web**: Gerenciamento fácil via navegador  
- ✅ **Persistência**: Contatos e histórico salvos em arquivos JSON
- ✅ **Importação**: Suporte a arquivos Excel/CSV para contatos
- ✅ **Agendamento**: Controle de pausar/retomar/excluir campanhas

## Como usar

### 1. Instalação
```bash
npm install
```

### 2. Iniciar servidor
```bash
npm start
```

### 3. Acessar interface
Abra http://localhost:3000 no navegador

### 4. Conectar WhatsApp
- Escaneie o QR code com seu WhatsApp
- Aguarde confirmação "WhatsApp pronto"

### 5. Configurar contatos
- **Adicionar individual**: Nome + número
- **Importar arquivo**: Excel/CSV com colunas `number`, `name`, `tags`
- **Lista manual**: Cole números separados por vírgula/linha

### 6. Agendar envios
- **Mensagem**: Digite o texto a enviar
- **Intervalo**: Tempo em minutos entre cada envio (ex: 2 = a cada 2 minutos)
- **Programar**: Inicia o envio automático 1 por 1

### Números sem DDI
Se sua lista tem números no formato 11999998888 (sem +55), o sistema agora adiciona automaticamente o código de país definido em DEFAULT_COUNTRY_CODE (padrão 55). 
Você pode mudar exportando a variável antes de iniciar:

No Windows PowerShell:
```
$env:DEFAULT_COUNTRY_CODE="52"; npm start
```

## Exemplo de uso

```
Contatos: 100 pessoas
Intervalo: 5 minutos
Comportamento: Envia para 1 pessoa a cada 5 minutos (não todas de uma vez)
Tempo total: ~8 horas para completar toda a lista
```

## Estrutura de arquivos

```
├── server.js          # Servidor Node.js + API
├── Script.js          # Frontend JavaScript  
├── index.html         # Interface web
├── Style.css          # Estilos
├── package.json       # Dependências
└── data/
    ├── recipients.json # Contatos salvos
    └── history.json   # Histórico de envios
```

## Endpoints da API

- `POST /schedule` - Criar agendamento
- `POST /schedule/pause` - Pausar agendamento  
- `POST /schedule/resume` - Retomar agendamento
- `POST /unschedule` - Excluir agendamento
- `GET /schedules` - Listar agendamentos
- `POST /recipients` - Adicionar contato
- `GET /recipients` - Listar contatos
- `GET /history` - Ver histórico de envios

## Dependências

- `whatsapp-web.js` - Cliente WhatsApp
- `express` - Servidor web
- `multer` - Upload de arquivos
- `xlsx` - Leitura de planilhas
- `qrcode` - Geração de QR codes