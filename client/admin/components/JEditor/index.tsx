import React, { useState } from 'react';
import { Button, Input } from 'antd';
import { CKEditor } from '@ckeditor/ckeditor5-react';
import ClassicEditor from '@ckeditor/ckeditor5-build-classic';
import style from './style.module.scss';
import '@ckeditor/ckeditor5-build-classic/build/translations/zh-cn';

type EditorDemoProps = {
    value?: string;
    onChange?: (val: string) => void;
};

const editorConfiguration = {
    toolbar: [
        'heading',
        '|',
        'bold',
        'italic',
        'link',
        'bulletedList',
        'numberedList',
        '|',
        'outdent',
        'indent',
        '|',
        'codeblock',
        'blockQuote',
        'insertTable',
        'undo',
        'redo',
    ],
    placeholder: '输入正文...',
    language: 'zh-cn',
};

export default function EditorDemo(props: EditorDemoProps): JSX.Element {
    const [html, setHtml] = useState(false);
    return (
        <div className={style.wrap + ' rich-text-editor'}>
            <Button onClick={() => setHtml(!html)}>{html ? '可视化编辑' : 'HTML 源码'}</Button>
            {html ? <Input.TextArea aria-label="HTML 源码" rows={12} value={props.value} onChange={(event) => props.onChange?.(event.target.value)} /> : <CKEditor
                editor={ClassicEditor as any}
                config={editorConfiguration as any}
                data={props.value}
                watchdogConfig={{ crashNumberLimit: 10 }}
                onChange={(event, editor) => {
                    props.onChange?.(editor.getData());
                }}
            />}
        </div>
    );
}
