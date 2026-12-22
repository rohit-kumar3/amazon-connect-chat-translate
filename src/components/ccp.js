import React, { useEffect, useState, useRef } from 'react';
import { Amplify } from 'aws-amplify';
import awsconfig from '../aws-exports';
import Chatroom from './chatroom';
import translateText from './translate';
import detectText from './detectText';
import {
  addChat,
  setLanguageTranslate,
  clearChat,
  useGlobalState,
  setCurrentContactId,
} from '../store/state';

Amplify.configure(awsconfig);

const Ccp = () => {
  const [languageTranslate] = useGlobalState('languageTranslate');
  var localLanguageTranslate = [];
  const [Chats] = useGlobalState('Chats');
  const [lang, setLang] = useState('');
  const [currentContactId] = useGlobalState('currentContactId');
  const [languageOptions] = useGlobalState('languageOptions');
  const [agentChatSessionState, setAgentChatSessionState] = useState([]);
  const [, setRefreshChild] = useState([]);
  const ccpInitialized = useRef(false);

  const connectUrl = 'https://aws-test9.my.connect.aws';

  // *******
  // 1. Subscribe to the chat session messages
  // *******
  function getEvents(contact, agentChatSession) {
    console.log(agentChatSession);
    contact
      .getAgentConnection()
      .getMediaController()
      .then((controller) => {
        controller.onMessage((messageData) => {
          if (
            messageData.chatDetails.participantId ===
            messageData.data.ParticipantId
          ) {
            console.log(
              `CDEBUG ===> Agent ${messageData.data.DisplayName} Says`,
              messageData.data.Content
            );
          } else {
            console.log(
              `CDEBUG ===> Customer ${messageData.data.DisplayName} Says`,
              messageData.data.Content
            );
            processChatText(
              messageData.data.Content,
              messageData.data.Type,
              messageData.data.ContactId
            );
          }
        });
      });
  }

  // *******
  // 2. Process & Translate incoming Customer chat
  // *******
  async function processChatText(content, type, contactId) {
    console.log(type);
    let textLang = '';
    for (var i = 0; i < languageTranslate.length; i++) {
      if (languageTranslate[i].contactId === contactId) {
        textLang = languageTranslate[i].lang;
        break;
      }
    }

    if (localLanguageTranslate.length === 0 || textLang === '') {
      let tempLang = await detectText(content);
      textLang = tempLang.textInterpretation.language;
    }

    function upsert(array, item) {
      const i = array.findIndex((_item) => _item.contactId === item.contactId);
      if (i > -1) array[i] = item;
      else array.push(item);
    }
    upsert(languageTranslate, { contactId: contactId, lang: textLang });
    setLanguageTranslate(languageTranslate);

    let translatedMessage = await translateText(content, textLang, 'en');
    console.log(
      `CDEBUG ===> Original Message: ` +
        content +
        `\n Translated Message: ` +
        translatedMessage
    );

    const sanitizeText = (text) => {
      if (typeof text !== 'string') return '';
      return text
        .replace(/&/g, '&amp;')
        .replace(/</g, '&lt;')
        .replace(/>/g, '&gt;')
        .replace(/"/g, '&quot;')
        .replace(/'/g, '&#039;');
    };

    const sanitizedContent = sanitizeText(content);
    const sanitizedTranslatedMessage = sanitizeText(translatedMessage);

    let data2 = {
      contactId: contactId,
      username: 'customer',
      content: <p>{sanitizedContent}</p>,
      translatedMessage: <p>{sanitizedTranslatedMessage}</p>,
    };
    addChat((prevMsg) => [...prevMsg, data2]);
  }

  // *******
  // 3. Subscribe to CCP, Chat, and Custom Views lifecycle events
  // *******
  function subscribeConnectEvents() {
    window.connect.core.onViewContact(function (event) {
      var contactId = event.contactId;
      console.log('CDEBUG ===> onViewContact', contactId);
      setCurrentContactId(contactId);
    });

    if (window.connect.ChatSession) {
      window.connect.contact((contact) => {
        // Ringing
        contact.onConnecting(() => {
          console.log('CDEBUG ===> onConnecting() >> contactId: ', contact.contactId);
        });

        // Accepted
        contact.onAccepted(async () => {
          console.log('CDEBUG ===> onAccepted: ', contact);
          const cnn = contact
            .getConnections()
            .find((cnn) => cnn.getType() === window.connect.ConnectionType.AGENT);

          if (cnn && contact.getType() === window.connect.ContactType.CHAT) {
            const agentChatSession = await cnn.getMediaController();
            setCurrentContactId(contact.contactId);
            setAgentChatSessionState((prev) => [
              ...prev,
              { [contact.contactId]: agentChatSession },
            ]);
          }

          const attributes = contact.getAttributes();
          if (attributes && attributes.x_lang) {
            localLanguageTranslate = attributes.x_lang.value;
            if (
              Object.keys(languageOptions).find(
                (key) => languageOptions[key] === localLanguageTranslate
              ) !== undefined
            ) {
              languageTranslate.push({
                contactId: contact.contactId,
                lang: localLanguageTranslate,
              });
              setLanguageTranslate(languageTranslate);
              setRefreshChild('updated');
            }
          }
        });

        // Connected: Start Chat Translation + Load Connected Custom View
        contact.onConnected(async () => {
          console.log('CDEBUG ===> onConnected() >> contactId: ', contact.contactId);

          // Start Chat listener if contact is a chat
          const cnn = contact
            .getConnections()
            .find((cnn) => cnn.getType() === window.connect.ConnectionType.AGENT);
          if (cnn && contact.getType() === window.connect.ContactType.CHAT) {
            const agentChatSession = await cnn.getMediaController();
            getEvents(contact, agentChatSession);
          }

          // Initialize Connected Custom View
          window.connect.agentApp.initApp(
            'customviews',
            'customviews-container',
            connectUrl + '/stargate/app',
            {
              style: 'width:400px; height:600px;',
              customViewsParams: {
                contact: contact,
                contactFlowId: 'c02e1480-d1a9-48cb-b7be-141c102fab22',
                iframeSuffix: `${contact.getContactId()}-c02e1480-d1a9-48cb-b7be-141c102fab22`,
                disableAutoDestroy: false,
              },
            }
          );
        });

        // ACW: Load ACW Custom View
        contact.onACW(() => {
          console.log('CDEBUG ===> onACW() >> contactId: ', contact.contactId);
          window.connect.agentApp.initApp(
            'customviews',
            'customviews-container',
            connectUrl + '/stargate/app',
            {
              style: 'width:400px; height:600px;',
              customViewsParams: {
                contact: contact,
                contactFlowId: 'c02e1480-d1a9-48cb-b7be-141c102fab22',
                iframeSuffix: `${contact.getContactId()}-c02e1480-d1a9-48cb-b7be-141c102fab22`,
                disableAutoDestroy: true,
                deduplicate: true,
                terminateCustomViewOptions: {
                  hideIframe: true,
                  timeout: 5000,
                  resolveIframe: true,
                },
              },
            }
          );
        });

        // Ended
        contact.onEnded(() => {
          console.log('CDEBUG ===> onEnded() >> contactId: ', contact.contactId);
          setLang('');
        });

        // Destroyed: Clear Chat Store + Terminate Custom View
        contact.onDestroy(() => {
          console.log('CDEBUG ===> onDestroy() >> contactId: ', contact.contactId);
          setCurrentContactId('');
          clearChat();

          window.connect.core.terminateCustomView(
            connectUrl,
            `${contact.getContactId()}-70f643e7-7565-431b-9eb7-f5d666fc7a34`,
            {
              resolveIframe: true,
              timeout: 5000,
              hideIframe: true,
            }
          );
        });
      });

      window.connect.agent((agent) => {
        agent.onStateChange((agentStateChange) => {
          console.log('CDEBUG ===> New State: ', agentStateChange.newState);
        });
      });
    } else {
      setTimeout(() => subscribeConnectEvents(), 3000);
    }
  }

  // *******
  // 4. Initialize CCP, Customer Profiles, Cases, and Wisdom once
  // *******
  useEffect(() => {
    if (ccpInitialized.current) return;
    ccpInitialized.current = true;

    window.connect.agentApp.initApp(
      'ccp',
      'ccp-container',
      connectUrl + '/ccp-v2/',
      {
        style: 'width:400px; height:600px;',
        ccpParams: {
          loginUrl:
            'https://launcher.myapps.microsoft.com/api/signin/d02071bb-7bed-48ba-8285-b12664f575ed?tenantId=599e51d6-2f8c-4347-8e59-1f795a51a98c&RelayState=https://us-west-2.console.aws.amazon.com/connect/federate/c57f93bd-4420-4f22-b560-a9bdde61a248?destination=%2Fconnect%2Fagent-app-v2',
          loginPopup: true,
          loginPopupAutoClose: true,
          loginOptions: {
            autoClose: true,
            height: 600,
            width: 400,
            top: 0,
            left: 0,
          },
          region: 'us-west-2',
          softphone: {
            allowFramedSoftphone: true,
            disableRingtone: false,
            allowFramedVideoCall: true,
            allowEarlyGum: true,
          },
          pageOptions: {
            enableAudioDeviceSettings: false,
            enableVideoDeviceSettings: false,
            enablePhoneTypeSettings: true,
          },
          ccpAckTimeout: 5000,
          ccpSynTimeout: 3000,
          ccpLoadTimeout: 10000,
        },
      }
    );

    window.connect.agentApp.initApp(
      'customerprofiles',
      'customerprofiles-container',
      connectUrl + '/customerprofiles-v2/',
      { 
        style: 'width:400px; height:600px;' 
      }
    );


    window.connect.agentApp.initApp(
      'cases',
      'cases-container',
      connectUrl + '/cases/agent-app/',
      { 
        style: 'width:400px; height:600px;' 
    }
    );

    window.connect.agentApp.initApp(
      'wisdom',
      'wisdom-container',
      connectUrl + '/wisdom-v2/',
      { 
        style: 'width:400px; height:600px;' 
      }
    );
    subscribeConnectEvents();
}, []);

return (
    <main style={{ display: 'flex', gap: '8px', overflowX: 'auto' }}>
        <div id="ccp-container" style={{ minWidth: '400px', height: '600px' }}></div>
        <div id="chatroom" style={{ minWidth: '400px', height: '600px' }}>
            <Chatroom session={agentChatSessionState} />
        </div>
        <div id="customerprofiles-container" style={{ minWidth: '400px', height: '600px' }}></div>
        <div id="cases-container" style={{ minWidth: '400px', height: '600px' }}></div>
        <div id="wisdom-container" style={{ minWidth: '400px', height: '600px' }}></div>
        <div id="customviews-container" style={{ minWidth: '400px', height: '600px' }}></div>
    </main>
    );
};
export default Ccp;


